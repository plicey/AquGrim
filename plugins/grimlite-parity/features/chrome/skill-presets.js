// Auto Attack's skill presets. Reference: Grimoire/UI/Root.cs:1515-1585 (getSkillPreset)
// and Tools/ClientConfig.cs: `SS.<CLASS>=...` in ClientConfig.cfg.
//
// A saved preset always has a class and a name. The editor remembers an unsaved draft for each
// detected class; selecting a preset loads that saved text into the draft and applies it at once.
// Edits stay in the draft and are read the next time Auto Attack is enabled. Save only writes the
// draft to its named preset; it does not reload or apply anything.
//
// Skills are separated by ';' (the reference's form) or ',' (common in hand-written configs).
// One safe condition may follow a skill: `3:SH>60` or `2:SM<30`. `wait` makes every normal skill
// wait out its own cooldown. Blocks: `if SH<50 { 2;3 }`, aura stacks:
// `if aura "Arcane Flux">=2 { 3;4 }`, `if target aura "Chi"=0 { 1 }`, and conjunctions:
// `if aura "A"=0 && aura "B"=0 { 1 }` (every condition must hold), optional casts:
// `cooldown { 4 }`. Aura names are matched case-insensitively by the game's own aura cache;
// a name cannot contain braces, quotes, semicolons, commas, `&&` or line breaks (the
// tokenizer's separators). A block is tested when the rotation reaches it and its steps then run in order,
// except that a block holding one skill is a priority check: it casts as soon as its skill is
// ready, ahead of the rest of the rotation (and of any spam or wait hold), and the rotation
// skips over it. Slot 0 keeps its rotation place.
// `await 2` waits for readiness and casts only that skill; `spam 0 2000ms` repeats for a duration.
// `spam 0 until SM<=15 max 5000ms` stops at the percentage or timeout (default max: 60000ms).
// `await spam ...` requires a usable cast before its stop condition can finish the step.
// Explicit waits: `wait 500ms` (1-60000ms) and `ready 2` (readiness only, no cast).
// Slot 5 is the game's potion action (POTION_SLOT in Game.as, ref "i1"), cast like a class skill.
// With no draft, the caller falls back to skills 1-4.

const fs = require('fs');
const path = require('path');
const operators = require('../auto-attack/operators.js');

const STORE_NAMESPACE = 'auto-attack';
const STORE_KEY = 'autoAttackPresets';
const SELECTION_KEY = 'autoAttackSelectedPresets';
const DRAFT_KEY = 'autoAttackDrafts';
const CONFIG_FILE = 'ClientConfig.cfg';
const FILE_PRESET_NAME = 'ClientConfig';
const OPERATOR_PATTERN = operators.PATTERN;
const OPERATOR_CAPTURE = operators.CAPTURE;
const SLOT_PATTERN = operators.SLOT_PATTERN;
const SLOT_CAPTURE = operators.SLOT_CAPTURE;
const SLOT_RANGE = operators.SLOT_RANGE;
const SAFE_CONDITION = new RegExp('^([^:]+):\\s*(SH|SM)\\s*' + OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
const PREDICATE_HP = new RegExp('^(SH|SM)\\s*' + OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
const PREDICATE_AURA = new RegExp('^(target\\s+)?aura\\s+(?:"([^"]+)"\\s*|(.+?)\\s+)' +
    OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
const SPAM_UNTIL = new RegExp('^spam\\s+' + SLOT_CAPTURE + '\\s+until\\s+(SH|SM)\\s*' + OPERATOR_CAPTURE +
    '\\s*(\\d+)(?:\\s+max\\s+(\\d+)ms)?$', 'i');
const SIMPLE_STEP = new RegExp('^' + SLOT_PATTERN + '(?:wait|:\\s*(?:SH|SM)\\s*' + OPERATOR_PATTERN + '\\s*\\d+)?$', 'i');
const READY_STEP = new RegExp('^ready\\s+' + SLOT_CAPTURE + '$', 'i');
const AWAIT_STEP = new RegExp('^await\\s+' + SLOT_CAPTURE + '$', 'i');
const TIMED_SPAM = new RegExp('^spam\\s+' + SLOT_CAPTURE + '\\s+(\\d+)ms$', 'i');
const COOLDOWN_SLOT = new RegExp('^' + SLOT_PATTERN + '$');

/** Split an If predicate on `&&` outside double quotes; a quoted name's `&&` stays in its clause. */
function splitConjunction(text) {
    const parts = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const character = text.charAt(i);
        if (character === '"') quoted = !quoted;
        if (!quoted && character === '&' && text.charAt(i + 1) === '&') {
            parts.push(current);
            current = '';
            i++;
            continue;
        }
        current += character;
    }
    parts.push(current);
    return parts.map(function (part) { return part.trim(); });
}

/**
 * One If predicate: an HP/MP percentage or an aura stack count, in the shape `safeAllows` reads.
 */
function conditionOf(text) {
    const condition = PREDICATE_HP.exec(text);
    if (condition) {
        if (Number(condition[3]) > 100) throw new Error('Percent must be from 0 to 100.');
        return { isMp: condition[1].toUpperCase() === 'SM', op: condition[2], value: Number(condition[3]) };
    }
    const auraCondition = PREDICATE_AURA.exec(text);
    if (!auraCondition) return null;
    const name = String(auraCondition[2] !== undefined ? auraCondition[2] : auraCondition[3]).trim();
    const nameError = operators.auraNameError(name);
    if (nameError) throw new Error(nameError);
    const row = { aura: name, op: auraCondition[4], value: Number(auraCondition[5]) };
    if (auraCondition[1]) row.target = true;
    return row;
}

const DEFAULT_SKILLS = [
    { index: '1', safe: false, wait: false },
    { index: '2', safe: false, wait: false },
    { index: '3', safe: false, wait: false },
    { index: '4', safe: false, wait: false }
];

function defaultSkills() {
    return DEFAULT_SKILLS.map(function (skill) { return Object.assign({}, skill); });
}

/** One preset value into the skills the loop runs. */
function parseLegacyPreset(value) {
    let text = String(value === null || value === undefined ? '' : value);
    const wait = /wait/i.test(text);
    text = text.replace(/wait/gi, '');

    const skills = [];
    text.split(/[;,\r\n]/).forEach(function (part) {
        const token = part.trim();
        if (!token) return;
        const safe = SAFE_CONDITION.exec(token);
        if (safe) {
            skills.push({
                index: safe[1].trim(),
                safe: true,
                isMp: safe[2].toUpperCase() === 'SM',
                op: safe[3],
                value: Number(safe[4]),
                wait: false
            });
            return;
        }
        const index = token.split(':')[0].trim();
        if (index) skills.push({ index: index, safe: false, wait: wait });
    });
    return skills;
}

/** Blocks are deliberately non-nested; legacy rotations keep their original parser. */
function parsePreset(value) {
    const text = String(value === null || value === undefined ? '' : value);
    if (!/[{}]|\b(if|else|cooldown|ready|await|spam)\b|\bwait\s+[^;,\s]/i.test(text)) return parseLegacyPreset(text);
    const rows = [];
    const parts = text.split(/([{};,\r\n])/).map(function (part) { return part.trim(); })
        .filter(function (part) { return part && !/^[;,]$/.test(part); });
    let block = null;
    let globalWait = false;
    for (let i = 0; i < parts.length; i++) {
        const token = parts[i];
        if (token === '}') {
            if (!block || rows.length === block.start) throw new Error('Unexpected or empty block.');
            if (block.row) {
                block.row.skip = rows.length;
                // A one-skill If is the priority form. The parser owns that fact so the tick
                // does not infer it from the row layout; slot 0 stays in the rotation.
                if (block.row.type === 'if' && rows.length === block.start + 1) {
                    const body = rows[block.start];
                    if (body && !body.type && body.index !== '0') block.row.priority = true;
                }
            }
            block = null;
            continue;
        }
        const isIf = /^if\s+/i.test(token);
        if (isIf || /^cooldown$/i.test(token)) {
            if (block || parts[++i] !== '{') throw new Error('Blocks need braces and cannot be nested.');
            let row = null;
            if (isIf) {
                const conditions = splitConjunction(token.replace(/^if\s+/i, '')).map(conditionOf);
                if (conditions.some(function (one) { return one === null; })) {
                    throw new Error('Invalid block syntax.');
                }
                row = conditions.length === 1
                    ? Object.assign({ type: 'if' }, conditions[0])
                    : { type: 'if', all: conditions };
            }
            if (row) rows.push(row);
            block = { row: row, start: rows.length };
            continue;
        }
        if (token === '{' || /\b(if|else|cooldown)\b/i.test(token)) throw new Error('Invalid block syntax.');
        const delay = /^wait\s+(\d+)ms$/i.exec(token);
        const ready = READY_STEP.exec(token);
        const awaited = AWAIT_STEP.exec(token);
        const spamText = token.replace(/^await\s+(?=spam\b)/i, '');
        const awaitSpam = spamText !== token;
        const spam = TIMED_SPAM.exec(spamText);
        const until = SPAM_UNTIL.exec(spamText);
        if (block && !block.row) {
            if (!COOLDOWN_SLOT.test(token)) throw new Error('Cooldown blocks contain only skills ' + SLOT_RANGE + '.');
            if (!rows.some(function (row) { return row.type === 'cooldown' && row.index === token; })) {
                rows.push({ type: 'cooldown', index: token });
            }
        } else if (until) {
            const ms = until[5] === undefined ? 60000 : Number(until[5]);
            if (ms < 1 || ms > 60000) throw new Error('Duration must be from 1 to 60000ms.');
            if (Number(until[4]) > 100) throw new Error('Percent must be from 0 to 100.');
            const row = { type: 'spam', index: until[1], ms: ms, until: true,
                isMp: until[2].toUpperCase() === 'SM', op: until[3], value: Number(until[4]) };
            if (awaitSpam) row.wait = true;
            rows.push(row);
        } else if (delay || spam) {
            const ms = Number(spam ? spam[2] : delay[1]);
            if (ms < 1 || ms > 60000) throw new Error('Duration must be from 1 to 60000ms.');
            const row = spam ? { type: 'spam', index: spam[1], ms: ms } : { type: 'delay', ms: ms };
            if (awaitSpam) row.wait = true;
            rows.push(row);
        } else if (awaited) {
            rows.push({ index: awaited[1], safe: false, wait: true });
        } else if (ready) {
            rows.push({ type: 'ready', index: ready[1] });
        } else if (/^wait$/i.test(token)) {
            globalWait = true;
        } else {
            if (!SIMPLE_STEP.test(token)) {
                throw new Error('Invalid step: ' + token);
            }
            const skill = parseLegacyPreset(token)[0];
            if (skill.safe && skill.value > 100) throw new Error('Percent must be from 0 to 100.');
            if (/wait/i.test(token)) globalWait = true;
            rows.push(skill);
        }
    }
    if (block) throw new Error('Missing closing brace.');
    if (globalWait) rows.forEach(function (row) { if (!row.type && !row.safe) row.wait = true; });
    return rows;
}

/** The raw `SS.<CLASS>=...` values, before they are parsed into skill rows. */
function parseConfigValues(text) {
    const values = {};
    String(text === null || text === undefined ? '' : text).split(/\r?\n/).forEach(function (line) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.charAt(0) === '#' || trimmed.charAt(0) === ';') return;
        const split = trimmed.indexOf('=');
        if (split === -1) return;
        const key = trimmed.slice(0, split).trim();
        if (!/^SS\./i.test(key)) return;
        const className = key.slice(3).trim().toUpperCase();
        const value = trimmed.slice(split + 1).trim();
        if (className && value) values[className] = value;
    });
    return values;
}

/** A ClientConfig.cfg text into { CLASS: [skills] }, keys upper-cased like the reference. */
function parseConfig(text) {
    const raw = parseConfigValues(text);
    const presets = {};
    Object.keys(raw).forEach(function (className) {
        const skills = parsePreset(raw[className]);
        if (skills.length) presets[className] = skills;
    });
    return presets;
}

function candidateFiles(appDataDirectory) {
    if (!appDataDirectory) return [];
    return [
        path.join(appDataDirectory, CONFIG_FILE),
        path.join(appDataDirectory, 'plugins', 'grimlite-parity', CONFIG_FILE)
    ];
}

function classKey(value) {
    return String(value === null || value === undefined ? '' : value).trim().toUpperCase();
}

function cleanName(value) {
    return String(value === null || value === undefined ? '' : value).trim();
}

function copyDraft(draft) {
    if (!draft) return null;
    return {
        className: draft.className,
        name: draft.name,
        text: draft.text,
        automaticBasicAttack: draft.automaticBasicAttack !== false,
        skills: parsePreset(draft.text)
    };
}

/**
 * @param {object} deps
 * @param {string} deps.appDataDirectory the app's data directory, where ClientConfig.cfg lives
 * @param {object} [deps.store] the plugin's auto-attack store (namespaced by the Host)
 * @param {Array<string>} [deps.files] explicit config paths, for tests
 * @param {Function} [deps.readFile] reader seam, for tests
 */
function createPresetSource(deps) {
    deps = deps || {};
    const store = deps.store || null;
    const files = Array.isArray(deps.files) ? deps.files : candidateFiles(deps.appDataDirectory);
    const readFile = deps.readFile || function (file) { return fs.readFileSync(file, 'utf8'); };
    let fileValues = {};
    let draft = null;

    function stored() {
        if (!store || typeof store.read !== 'function') return {};
        try { return store.read() || {}; } catch (error) { return {}; }
    }

    /** Only named class presets from the new nested store shape are read. */
    function storedPresets(className) {
        const tree = stored()[STORE_KEY];
        const node = tree && typeof tree === 'object' && !Array.isArray(tree)
            ? tree[classKey(className)] : null;
        if (!node || typeof node !== 'object' || Array.isArray(node)) return {};
        const out = {};
        Object.keys(node).forEach(function (name) {
            if (!cleanName(name)) return;
            const value = node[name];
            if (typeof value === 'string') out[name] = { text: value, automaticBasicAttack: stored().automaticBasicAttack !== false };
            else if (value && typeof value.text === 'string') out[name] = value;
        });
        return out;
    }

    function rawForClass(className) {
        const key = classKey(className);
        const out = {};
        if (key && fileValues[key]) {
            out[FILE_PRESET_NAME] = { text: fileValues[key], stored: false, automaticBasicAttack: stored().automaticBasicAttack !== false };
        }
        const saved = storedPresets(key);
        Object.keys(saved).forEach(function (name) {
            out[name] = Object.assign({}, saved[name], { stored: true });
        });
        return out;
    }

    function presetList(className) {
        const raw = rawForClass(className);
        return Object.keys(raw).sort(function (a, b) {
            return a.toLowerCase().localeCompare(b.toLowerCase());
        }).map(function (name) {
            let skills = [];
            let error = null;
            try { skills = parsePreset(raw[name].text); } catch (failure) { error = failure.message; }
            return { name: name, text: raw[name].text, stored: raw[name].stored, skills: skills, error: error };
        });
    }

    function reload() {
        let text = null;
        for (let i = 0; i < files.length && text === null; i++) {
            try {
                text = readFile(files[i]);
            } catch (error) {
                // Try the next place the user may have put the file.
            }
        }
        fileValues = text === null ? {} : parseConfigValues(text);
        return presetList(draft && draft.className);
    }

    function writeStored(name, value) {
        if (!store || typeof store.write !== 'function') {
            throw new Error('this build cannot save Auto Attack presets');
        }
        const data = Object.assign({}, stored());
        const tree = data[STORE_KEY] && typeof data[STORE_KEY] === 'object' && !Array.isArray(data[STORE_KEY])
            ? Object.assign({}, data[STORE_KEY]) : {};
        const key = classKey(name.className);
        const existing = tree[key] && typeof tree[key] === 'object' && !Array.isArray(tree[key])
            ? Object.assign({}, tree[key]) : {};
        if (value === null) delete existing[name.preset];
        else existing[name.preset] = value;
        if (Object.keys(existing).length) tree[key] = existing;
        else delete tree[key];
        if (Object.keys(tree).length) data[STORE_KEY] = tree;
        else delete data[STORE_KEY];
        store.write(data);
    }

    function rememberedName(className) {
        const selections = stored()[SELECTION_KEY];
        return selections && typeof selections === 'object' && !Array.isArray(selections) &&
            typeof selections[classKey(className)] === 'string'
            ? selections[classKey(className)] : null;
    }

    function remember(className, name, editor) {
        if (!store || typeof store.write !== 'function') return;
        const key = classKey(className);
        if (!key) return;
        const data = Object.assign({}, stored());
        const previous = data[SELECTION_KEY];
        const selections = previous && typeof previous === 'object' && !Array.isArray(previous)
            ? Object.assign({}, previous) : {};
        if (name) selections[key] = name;
        else delete selections[key];
        if (Object.keys(selections).length) data[SELECTION_KEY] = selections;
        else delete data[SELECTION_KEY];
        if (editor !== undefined) {
            const previousDrafts = data[DRAFT_KEY];
            const drafts = previousDrafts && typeof previousDrafts === 'object' && !Array.isArray(previousDrafts)
                ? Object.assign({}, previousDrafts) : {};
            if (editor) drafts[key] = { name: editor.name, text: editor.text, automaticBasicAttack: editor.automaticBasicAttack !== false };
            else delete drafts[key];
            if (Object.keys(drafts).length) data[DRAFT_KEY] = drafts;
            else delete data[DRAFT_KEY];
        }
        store.write(data);
    }

    function findName(className, name) {
        const wanted = cleanName(name).toLowerCase();
        if (!wanted) return null;
        const raw = rawForClass(className);
        return Object.keys(raw).find(function (one) {
            return one.toLowerCase() === wanted;
        }) || null;
    }

    function savePreset(className, name, text, automaticBasicAttack) {
        if (automaticBasicAttack !== undefined && typeof automaticBasicAttack !== 'boolean') {
            throw new Error('Expected a boolean for automatic basic attack.');
        }
        const key = classKey(className);
        const preset = cleanName(name);
        const value = String(text === null || text === undefined ? '' : text);
        if (!key) throw new Error('choose a class before saving');
        if (!preset) throw new Error('enter a preset name before saving');
        if (!value.trim()) throw new Error('enter a skill rotation before saving');
        parsePreset(value);
        // Saving "boss" over "Boss" updates that preset rather than creating a look-alike.
        const storedName = findName(key, preset) || preset;
        writeStored({ className: key, preset: storedName }, { text: value,
            automaticBasicAttack: automaticBasicAttack === undefined
                ? (draftFor(key) || stored()).automaticBasicAttack !== false : automaticBasicAttack !== false });
        return presetList(key);
    }

    function deletePreset(className, name) {
        const key = classKey(className);
        const preset = findName(key, name);
        if (!preset) return presetList(key);
        writeStored({ className: key, preset: preset }, null);
        if (cleanName(rememberedName(key)).toLowerCase() === preset.toLowerCase()) remember(key, null);
        draftFor(key);
        return presetList(key);
    }

    function setDraft(className, text, name, automaticBasicAttack) {
        if (automaticBasicAttack !== undefined && typeof automaticBasicAttack !== 'boolean') {
            throw new Error('Expected a boolean for automatic basic attack.');
        }
        const next = {
            className: classKey(className),
            name: cleanName(name) || null,
            automaticBasicAttack: automaticBasicAttack === undefined
                ? (draftFor(className) || stored()).automaticBasicAttack !== false : automaticBasicAttack !== false,
            text: String(text === null || text === undefined ? '' : text)
        };
        parsePreset(next.text);
        remember(next.className, next.name, next);
        draft = next;
        return copyDraft(draft);
    }

    function draftFor(className) {
        const key = classKey(className);
        if (!draft || draft.className !== key) {
            const drafts = stored()[DRAFT_KEY];
            const editor = drafts && typeof drafts === 'object' && !Array.isArray(drafts) ? drafts[key] : null;
            draft = editor && typeof editor === 'object' && typeof editor.text === 'string'
                ? { className: key, name: cleanName(editor.name) || null, text: editor.text, automaticBasicAttack: editor.automaticBasicAttack === undefined
                    ? stored().automaticBasicAttack !== false : editor.automaticBasicAttack !== false } : null;
        }
        if (draft && draft.className === key) {
            if (!draft.name || findName(key, draft.name)) return copyDraft(draft);
            return setDraft(key, draft.text, null, draft.automaticBasicAttack);
        }
        const remembered = rememberedName(key);
        const preset = findName(key, remembered);
        if (!preset) {
            if (remembered) remember(key, null);
            return null;
        }
        const raw = rawForClass(key)[preset];
        return setDraft(key, raw.text, preset, raw.automaticBasicAttack !== false);
    }

    function clearDraft(className) {
        remember(className || (draft && draft.className), null, null);
        if (!className || (draft && draft.className === classKey(className))) draft = null;
        return null;
    }

    function loadPreset(className, name) {
        const key = classKey(className);
        const preset = findName(key, name);
        if (!preset) return null;
        const raw = rawForClass(key)[preset];
        return setDraft(key, raw.text, preset, raw.automaticBasicAttack !== false);
    }

    reload();

    return {
        reload: reload,
        presetList: presetList,
        rawForClass: rawForClass,
        savePreset: savePreset,
        deletePreset: deletePreset,
        loadPreset: loadPreset,
        setDraft: setDraft,
        draftFor: draftFor,
        clearDraft: clearDraft
    };
}

module.exports = {
    STORE_NAMESPACE: STORE_NAMESPACE,
    STORE_KEY: STORE_KEY,
    SELECTION_KEY: SELECTION_KEY,
    DRAFT_KEY: DRAFT_KEY,
    CONFIG_FILE: CONFIG_FILE,
    FILE_PRESET_NAME: FILE_PRESET_NAME,
    DEFAULT_SKILLS: DEFAULT_SKILLS,
    SLOTS: operators.SLOTS,
    compare: operators.compare,
    defaultSkills: defaultSkills,
    parsePreset: parsePreset,
    parseConfigValues: parseConfigValues,
    parseConfig: parseConfig,
    candidateFiles: candidateFiles,
    createPresetSource: createPresetSource
};
