// The rotation language: the operator and slot tables, the editor's builders, and the parser.
//
// One home for the grammar the Auto Attack editor writes, the preset store parses, and the
// runner executes. The builder and the parser share the tables below, so a step the editor can
// produce is a step the parser accepts, and one comparison table decides what `>` means.
//
// Skills are separated by ';' (the reference's form) or ',' (common in hand-written configs).
// One safe condition may follow a skill: `3:SH>60` or `2:SM<30`. `wait` makes every normal skill
// wait out its own cooldown. Bracket groups: `(3;4)` is one rotation position whose skills are
// all checked first and then cast in the written order only when every skill is ready.
// Blocks: `if SH<50 { 2;3 }`, aura stacks:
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
// With no rotation, the runner falls back to skills 1-4.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) module.exports = factory();
    else root.autoAttackGrammar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    // The order matters for the parser's regex alternation: the two-character forms first.
    var OPERATORS = {
        '>=': function (actual, expected) { return actual >= expected; },
        '<=': function (actual, expected) { return actual <= expected; },
        '=': function (actual, expected) { return actual === expected; },
        '>': function (actual, expected, strict) { return strict ? actual > expected : actual >= expected; },
        '<': function (actual, expected, strict) { return strict ? actual < expected : actual <= expected; }
    };
    var LIST = Object.keys(OPERATORS);
    // The editor writes the inclusive forms only; strict > and < remain for hand-written text.
    var INCLUSIVE = LIST.filter(function (op) { return op.indexOf('=') !== -1; });
    var LABELS = { '>=': 'At least', '<=': 'At most', '=': 'Exactly' };
    // world.actions.active: 0 is the auto attack, 1-4 the class skills, 5 the equipped potion.
    var SLOTS = ['0', '1', '2', '3', '4', '5'];
    var SLOT_LABELS = {
        '0': 'Basic attack (button 1)',
        '1': 'Skill 1',
        '2': 'Skill 2',
        '3': 'Skill 3',
        '4': 'Skill 4',
        '5': 'Skill 5 (potion)'
    };

    // An aura name the If grammar can carry: no separators, quotes, line breaks or the `&&`
    // conjunction. Shared so the parser and the editor refuse the same names with one message.
    var AURA_NAME_INVALID = /[{};,"\r\n]|&&/;
    function auraNameError(name) {
        var clean = String(name === null || name === undefined ? '' : name).trim();
        if (!clean) return 'Enter an aura name.';
        if (AURA_NAME_INVALID.test(clean)) {
            return 'Aura names cannot contain { } ; , " && or line breaks.';
        }
        return null;
    }

    function compare(operator, actual, expected, strict) {
        var check = OPERATORS[operator];
        return check ? check(actual, expected, strict === true) : null;
    }

    var OPERATOR_PATTERN = '(?:' + LIST.join('|') + ')';
    var OPERATOR_CAPTURE = '(' + LIST.join('|') + ')';
    var SLOT_PATTERN = '(?:' + SLOTS.join('|') + ')';
    var SLOT_CAPTURE = '(' + SLOTS.join('|') + ')';
    var SLOT_RANGE = SLOTS[0] + ' to ' + SLOTS[SLOTS.length - 1];
    var SLOT_ONE = new RegExp('^' + SLOT_PATTERN + '$');
    var SLOT_LIST = new RegExp('^' + SLOT_PATTERN + '(?:[;,\\s]+' + SLOT_PATTERN +
        ')*[;,\\s]*$');

    // ---------------------------------------------------------------- the editor's builders

    function format(skill, condition, comparator, threshold) {
        if (!SLOT_ONE.test(skill)) throw new Error('Choose a skill from ' + SLOT_RANGE + '.');
        if (condition === '') return skill;
        if (condition !== 'SH' && condition !== 'SM') throw new Error('Choose HP or MP.');
        if (INCLUSIVE.indexOf(comparator) === -1) throw new Error('Choose a comparison.');
        if (!/^\d+$/.test(threshold) || Number(threshold) > 100) {
            throw new Error('Enter a whole percentage from 0 to 100.');
        }
        return skill + ':' + condition + comparator + Number(threshold);
    }

    function insert(text, start, end, step) {
        var before = text.slice(0, start);
        var after = text.slice(end);
        if (/^(if\b|cooldown\b)/i.test(step) &&
            (before.match(/\{/g) || []).length !== (before.match(/\}/g) || []).length) {
            throw new Error('Blocks cannot be nested. Select steps outside a block.');
        }
        // Preserve whitespace while separating a step inserted inside an existing token.
        var prefix = /[^;,\r\n\s][^\S\r\n]*$/.test(before) ? ';' : '';
        var suffix = /^[^\S\r\n]*[^;,\r\n\s]/.test(after) ? ';' : '';
        return { text: before + prefix + step + suffix + after,
            caret: before.length + prefix.length + step.length + suffix.length };
    }

    function block(condition, comparator, threshold, text) {
        if (!condition) throw new Error('Choose HP or MP for the block.');
        if (/[{}]|\b(if|else|cooldown)\b/i.test(text)) throw new Error('Blocks cannot be nested.');
        var predicate = format('1', condition, comparator, threshold).slice(2);
        return 'if ' + predicate + ' {\n' + (text.trim() || '1;2') + '\n}';
    }

    function aura(condition, name, comparator, stacks, text) {
        if (condition !== 'AURA' && condition !== 'TAURA') throw new Error('Choose my aura or the target aura.');
        var clean = String(name === null || name === undefined ? '' : name).trim();
        var nameError = auraNameError(clean);
        if (nameError) throw new Error(nameError);
        if (INCLUSIVE.indexOf(comparator) === -1) throw new Error('Choose a comparison.');
        if (!/^\d+$/.test(String(stacks))) throw new Error('Enter whole stacks of 0 or more.');
        var body = String(text === null || text === undefined ? '' : text).trim() || '1;2';
        if (/[{}]|\b(if|else|cooldown)\b/i.test(body)) throw new Error('Blocks cannot be nested.');
        return 'if ' + (condition === 'TAURA' ? 'target aura ' : 'aura ') + '"' + clean + '"' +
            comparator + Number(stacks) + ' {\n' + body + '\n}';
    }

    function cooldown(text, skill) {
        var skills = text.trim() || skill;
        if (!SLOT_LIST.test(skills)) {
            throw new Error('Select only skills ' + SLOT_RANGE + ' for Cooldown.');
        }
        return 'cooldown { ' + skills.split(/[;,\s]+/).filter(Boolean).join(';') + ' }';
    }

    function wait(duration) {
        if (!/^\d+$/.test(duration) || Number(duration) < 1 || Number(duration) > 60000) {
            throw new Error('Wait must be from 1 to 60000ms.');
        }
        return 'wait ' + Number(duration) + 'ms';
    }

    function spam(skill, duration) {
        return 'spam ' + format(skill, '', '', '') + ' ' + wait(duration).slice(5);
    }

    function spamUntil(skill, condition, comparator, threshold, duration) {
        if (!condition) throw new Error('Choose HP or MP for the stop condition.');
        var predicate = format(skill, condition, comparator, threshold).slice(2);
        return 'spam ' + skill + ' until ' + predicate + ' max ' + wait(duration).slice(5);
    }

    // ---------------------------------------------------------------- the parser

    var SAFE_CONDITION = new RegExp('^([^:]+):\\s*(SH|SM)\\s*' + OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
    var PREDICATE_HP = new RegExp('^(SH|SM)\\s*' + OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
    var PREDICATE_AURA = new RegExp('^(target\\s+)?aura\\s+(?:"([^"]+)"\\s*|(.+?)\\s+)' +
        OPERATOR_CAPTURE + '\\s*(\\d+)$', 'i');
    var SPAM_UNTIL = new RegExp('^spam\\s+' + SLOT_CAPTURE + '\\s+until\\s+(SH|SM)\\s*' + OPERATOR_CAPTURE +
        '\\s*(\\d+)(?:\\s+max\\s+(\\d+)ms)?$', 'i');
    var SIMPLE_STEP = new RegExp('^' + SLOT_PATTERN + '(?:wait|:\\s*(?:SH|SM)\\s*' + OPERATOR_PATTERN +
        '\\s*\\d+)?$', 'i');
    var READY_STEP = new RegExp('^ready\\s+' + SLOT_CAPTURE + '$', 'i');
    var AWAIT_STEP = new RegExp('^await\\s+' + SLOT_CAPTURE + '$', 'i');
    var TIMED_SPAM = new RegExp('^spam\\s+' + SLOT_CAPTURE + '\\s+(\\d+)ms$', 'i');
    var COOLDOWN_SLOT = new RegExp('^' + SLOT_PATTERN + '$');

    /**
     * Split text on unquoted separators. `separator(source, at, current)` answers the separator
     * string at `at` or ''. Returns `[chunk, separator, chunk, ...]` with empty chunks included.
     */
    function splitOutsideQuotes(text, separator) {
        var pieces = [];
        var current = '';
        var quoted = false;
        for (var i = 0; i < text.length; i++) {
            var character = text.charAt(i);
            if (character === '"') { quoted = !quoted; current += character; continue; }
            var found = quoted ? '' : separator(text, i, current);
            if (found) {
                pieces.push(current);
                pieces.push(found);
                current = '';
                i += found.length - 1;
                continue;
            }
            current += character;
        }
        pieces.push(current);
        return pieces;
    }

    /** Split an If predicate on `&&` outside double quotes; a quoted name's `&&` stays in its clause. */
    function splitConjunction(text) {
        return splitOutsideQuotes(text, function (source, at) {
            return source.charAt(at) === '&' && source.charAt(at + 1) === '&' ? '&&' : '';
        }).filter(function (piece, index) { return index % 2 === 0; })
            .map(function (part) { return part.trim(); });
    }

    /**
     * One If predicate: an HP/MP percentage or an aura stack count, in the shape the runner reads.
     */
    function conditionOf(text) {
        var condition = PREDICATE_HP.exec(text);
        if (condition) {
            if (Number(condition[3]) > 100) throw new Error('Percent must be from 0 to 100.');
            return { isMp: condition[1].toUpperCase() === 'SM', op: condition[2], value: Number(condition[3]) };
        }
        var auraCondition = PREDICATE_AURA.exec(text);
        if (!auraCondition) return null;
        var name = String(auraCondition[2] !== undefined ? auraCondition[2] : auraCondition[3]).trim();
        var nameError = auraNameError(name);
        if (nameError) throw new Error(nameError);
        var row = { aura: name, op: auraCondition[4], value: Number(auraCondition[5]) };
        if (auraCondition[1]) row.target = true;
        return row;
    }

    var DEFAULT_SKILLS = [
        { index: '1', safe: false, wait: false },
        { index: '2', safe: false, wait: false },
        { index: '3', safe: false, wait: false },
        { index: '4', safe: false, wait: false }
    ];

    function defaultSkills() {
        return DEFAULT_SKILLS.map(function (skill) { return Object.assign({}, skill); });
    }

    /** One legacy preset value into the skills the loop runs. */
    function parseLegacy(value) {
        var text = String(value === null || value === undefined ? '' : value);
        var globalWait = /wait/i.test(text);
        text = text.replace(/wait/gi, '');

        var skills = [];
        text.split(/[;,\r\n]/).forEach(function (part) {
            var token = part.trim();
            if (!token) return;
            var safe = SAFE_CONDITION.exec(token);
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
            var index = token.split(':')[0].trim();
            if (index) skills.push({ index: index, safe: false, wait: globalWait });
        });
        return skills;
    }

    /**
     * Split on the syntax's separators without cutting through a quoted aura name or an If
     * predicate (an unquoted aura name may still contain parentheses).
     */
    function splitParts(text) {
        var inIfHeader = false;
        var pieces = splitOutsideQuotes(text, function (source, at, current) {
            var character = source.charAt(at);
            if (!inIfHeader && current.trim() === '' && /^if\s+/i.test(source.slice(at))) {
                inIfHeader = true;
            }
            if (character === '{') {
                inIfHeader = false;
                return character;
            }
            if (character === '}' || character === ';' || character === ',' ||
                character === '\r' || character === '\n') {
                inIfHeader = false;
                return character;
            }
            if (!inIfHeader && (character === '(' || character === ')')) return character;
            return '';
        });
        var parts = [];
        pieces.forEach(function (piece, index) {
            if (index % 2 === 1) {
                if (piece === '{' || piece === '}' || piece === '(' || piece === ')') parts.push(piece);
                return;
            }
            var trimmed = piece.trim();
            if (trimmed) parts.push(trimmed);
        });
        return parts;
    }

    /** Blocks are deliberately non-nested; legacy rotations keep their original parser. */
    function parse(value) {
        var text = String(value === null || value === undefined ? '' : value);
        if (!/[{}()]|\b(if|else|cooldown|ready|await|spam)\b|\bwait\s+[^;,\s]/i.test(text)) return parseLegacy(text);
        var rows = [];
        var parts = splitParts(text);
        var blockRow = null;
        var group = null;
        var globalWait = false;
        for (var i = 0; i < parts.length; i++) {
            var token = parts[i];
            if (group) {
                if (token === ')') {
                    if (!group.length) throw new Error('Empty bracket group.');
                    rows.push({ type: 'group', skills: group });
                    group = null;
                } else if (token === '(') {
                    throw new Error('Brackets cannot be nested.');
                } else {
                    if (!COOLDOWN_SLOT.test(token)) {
                        throw new Error('Bracket groups contain only skills ' + SLOT_RANGE + '.');
                    }
                    group.push({ index: token });
                }
                continue;
            }
            if (token === '(') {
                if (blockRow && !blockRow.row) throw new Error('Cooldown blocks contain only skills ' + SLOT_RANGE + '.');
                group = [];
                continue;
            }
            if (token === ')') throw new Error('Unexpected closing bracket.');
            if (token === '}') {
                if (!blockRow || rows.length === blockRow.start) throw new Error('Unexpected or empty block.');
                if (blockRow.row) {
                    blockRow.row.skip = rows.length;
                    // A one-skill If is the priority form. The parser owns that fact so the tick
                    // does not infer it from the row layout; slot 0 stays in the rotation.
                    if (blockRow.row.type === 'if' && rows.length === blockRow.start + 1) {
                        var body = rows[blockRow.start];
                        if (body && !body.type && body.index !== '0') blockRow.row.priority = true;
                    }
                }
                blockRow = null;
                continue;
            }
            var isIf = /^if\s+/i.test(token);
            if (isIf || /^cooldown$/i.test(token)) {
                if (blockRow || parts[++i] !== '{') throw new Error('Blocks need braces and cannot be nested.');
                var row = null;
                if (isIf) {
                    var conditions = splitConjunction(token.replace(/^if\s+/i, '')).map(conditionOf);
                    if (conditions.some(function (one) { return one === null; })) {
                        throw new Error('Invalid block syntax.');
                    }
                    row = conditions.length === 1
                        ? Object.assign({ type: 'if' }, conditions[0])
                        : { type: 'if', all: conditions };
                }
                if (row) rows.push(row);
                blockRow = { row: row, start: rows.length };
                continue;
            }
            if (token === '{' || /\b(if|else|cooldown)\b/i.test(token)) throw new Error('Invalid block syntax.');
            var delay = /^wait\s+(\d+)ms$/i.exec(token);
            var ready = READY_STEP.exec(token);
            var awaited = AWAIT_STEP.exec(token);
            var spamText = token.replace(/^await\s+(?=spam\b)/i, '');
            var awaitSpam = spamText !== token;
            var spam = TIMED_SPAM.exec(spamText);
            var until = SPAM_UNTIL.exec(spamText);
            if (blockRow && !blockRow.row) {
                if (!COOLDOWN_SLOT.test(token)) throw new Error('Cooldown blocks contain only skills ' + SLOT_RANGE + '.');
                if (!rows.some(function (row) { return row.type === 'cooldown' && row.index === token; })) {
                    rows.push({ type: 'cooldown', index: token });
                }
            } else if (until) {
                var ms = until[5] === undefined ? 60000 : Number(until[5]);
                if (ms < 1 || ms > 60000) throw new Error('Duration must be from 1 to 60000ms.');
                if (Number(until[4]) > 100) throw new Error('Percent must be from 0 to 100.');
                var spamRow = { type: 'spam', index: until[1], ms: ms, until: true,
                    isMp: until[2].toUpperCase() === 'SM', op: until[3], value: Number(until[4]) };
                if (awaitSpam) spamRow.wait = true;
                rows.push(spamRow);
            } else if (delay || spam) {
                var duration = Number(spam ? spam[2] : delay[1]);
                if (duration < 1 || duration > 60000) throw new Error('Duration must be from 1 to 60000ms.');
                var timed = spam ? { type: 'spam', index: spam[1], ms: duration } : { type: 'delay', ms: duration };
                if (awaitSpam) timed.wait = true;
                rows.push(timed);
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
                var skill = parseLegacy(token)[0];
                if (skill.safe && skill.value > 100) throw new Error('Percent must be from 0 to 100.');
                if (/wait/i.test(token)) globalWait = true;
                rows.push(skill);
            }
        }
        if (group) throw new Error('Missing closing bracket.');
        if (blockRow) throw new Error('Missing closing brace.');
        if (globalWait) rows.forEach(function (row) { if (!row.type && !row.safe) row.wait = true; });
        return rows;
    }

    return {
        parse: parse,
        format: format,
        insert: insert,
        block: block,
        aura: aura,
        cooldown: cooldown,
        wait: wait,
        spam: spam,
        spamUntil: spamUntil,
        compare: compare,
        SLOTS: SLOTS,
        DEFAULT_SKILLS: DEFAULT_SKILLS,
        defaultSkills: defaultSkills,
        // The editor's own names for the tables, kept so its markup reads the same.
        comparators: INCLUSIVE,
        comparatorLabels: LABELS,
        slots: SLOTS,
        slotLabels: SLOT_LABELS
    };
});
