// The game bridge: a small loader that boots Artix's loader in the shared ApplicationDomain,
// then registers the call surface the parity features drive against the loader's Game root.
//
// Three facts decide its shape, all measured (docs/research/grimlite-bridge-spike.md):
//
//   1. Chromium's Flash runtime denies cross-origin ApplicationDomain access, so loading the
//      game cross-origin fails with #2119/#2121. The page, this SWF and the game SWF must share
//      one origin - which is what the client's loopback game origin provides.
//   2. ApplicationDomain.currentDomain must be passed explicitly. Without it the game's classes
//      live in a child domain reachable only through getDefinition; with it they are first-class
//      here (509 classes enumerable, currentTotal 510), which is what makes the game's internals
//      addressable rather than merely lookup-able.
//   3. The entry point must not be compiled in. Loader4 performs the game's startup and passes
//      its FlashVars into Game.params; loading the current Game*.swf directly leaves it stopped
//      on its first frame with no login screen.
//
// The call surface is the reference loader's, not the stock game's: the names below are the ones
// the reference's features call, and most of them exist only in its own loader.

package {
    import flash.display.Loader;
    import flash.display.Sprite;
    import flash.display.Stage;
    import flash.display.StageScaleMode;
    import flash.events.Event;
    import flash.events.IOErrorEvent;
    import flash.events.SecurityErrorEvent;
    import flash.events.TimerEvent;
    import flash.external.ExternalInterface;
    import flash.net.URLRequest;
    import flash.system.ApplicationDomain;
    import flash.system.LoaderContext;
    import flash.system.Security;
    import flash.utils.getQualifiedClassName;
    import flash.utils.getTimer;
    import flash.utils.Timer;

    public class AquaBridge extends Sprite {
        // Bounded so a page that never polls cannot grow the movie's memory without limit.
        private static const MAX_EVENTS:int = 200;

        private var rangeEnabled:Boolean = false;
        private var rangeRoot:Object = null;
        private var rangeOriginals:Array = [];
        private var walkSpeedEnabled:Boolean = false;
        private var walkSpeed:Number = 20;
        private var walkRoot:Object = null;
        private var skipCutscenes:Boolean = false;
        private var skipRoot:Object = null;
        private var skipScene:Object = null;
        private var skipObserved:Object = null;
        private var skipMovie:Object = null;
        private var skipTransfers:int = 0;
        private var skipLast:String = 'off';
        private var game:Object = null;          // the game's own root object
        private var domain:ApplicationDomain;    // where the game's classes live (ours)
        private var events:Array = [];
        private var measuredFps:Number = 0;
        private var measuredFrames:int = 0;
        private var measuredSince:Number = 0;
        private var gameLoader:Loader;
        private var gameRootWait:Timer;
        private var base:String = '';

        public function AquaBridge() {
            // Both reference loaders open themselves to the page and to the game they load.
            Security.allowDomain('*');
            Security.allowInsecureDomain('*');

            domain = ApplicationDomain.currentDomain;
            // The reference's AxShockwaveFlash defaults to ShowAll, so the game follows the
            // window's size instead of staying fixed at its authored stage size. Leave align at
            // its default: with ShowAll, that centers the letterboxed stage in the window.
            stage.scaleMode = StageScaleMode.SHOW_ALL;

            registerCallSurface();
            addEventListener(Event.ENTER_FRAME, measureFps);

            // The base is this movie's own directory, resolved from where it was served. Loader4
            // and the game it loads therefore both use the loopback origin shared with this bridge.
            base = ownBase();
            if (base.length === 0) {
                emit('error', 'cannot tell where this movie was served from, so the game cannot be found');
            } else {
                resolveThenLoad();
            }
        }

        /** This movie's URL up to and including the last '/', or '' when it cannot be read. */
        private function ownBase():String {
            var out:String = '';
            try {
                // url is this movie's own URL; loaderURL is the loader's, which for a top-level
                // embed is the same thing but is empty in some player versions.
                var here:String = loaderInfo.url;
                if (!here) here = loaderInfo.loaderURL;
                if (here && here.indexOf('/') !== -1) out = here.substring(0, here.lastIndexOf('/') + 1);
            } catch (e:Error) {
                out = '';
            }
            return out;
        }

        // ---------------------------------------------------------------- call surface

        private function registerCallSurface():void {
            addCallback('getGameObject', aqGetGameObject);
            addCallback('getGameObjectS', aqGetGameObjectS);
            addCallback('setGameObject', aqSetGameObject);
            addCallback('callGameFunction', aqCallGameFunction);
            addCallback('callGameFunction0', aqCallGameFunction0);
            addCallback('isNull', aqIsNull);
            addCallback('sendClientPacket', aqSendClientPacket);
            addCallback('pollEvents', aqPollEvents);
            addCallback('AttackMonster', aqAttackMonster);
            addCallback('AttackMonsterByMonMapId', aqAttackMonsterByMonMapId);
            addCallback('UseSkill', aqUseSkill);
            addCallback('ForceUseSkill', aqForceUseSkill);
            addCallback('CancelTargetSelf', aqCancelTargetSelf);
            addCallback('SetTargetPvP', aqSetTargetPvP);
            addCallback('RejectDrop', aqRejectDrop);
            addCallback('GetItemTree', aqGetItemTree);
            addCallback('SetInfiniteRangeEnabled', aqSetInfiniteRangeEnabled);
            addCallback('SetWalkSpeedEnabled', aqSetWalkSpeedEnabled);
            addCallback('SetSkipCutscenesEnabled', aqSetSkipCutscenesEnabled);
            addCallback('GetSkipCutscenesStatus', aqGetSkipCutscenesStatus);
            addCallback('getBridgeFps', aqGetBridgeFps);
        }

        private function addCallback(name:String, fn:Function):void {
            try {
                ExternalInterface.addCallback(name, fn);
            } catch (e:Error) {
                emit('error', 'could not register ' + name + ': ' + e.message);
            }
        }

        private function measureFps(event:Event):void {
            var now:Number = getTimer();
            if (measuredSince == 0) measuredSince = now;
            measuredFrames++;
            var elapsed:Number = now - measuredSince;
            if (elapsed < 1000) return;
            measuredFps = measuredFrames * 1000 / elapsed;
            measuredFrames = 0;
            measuredSince = now;
        }

        private function aqGetBridgeFps():String {
            return String(Math.round(measuredFps * 10) / 10);
        }

        private function restoreInfiniteRange():void {
            for (var i:int = 0; i < rangeOriginals.length; i++) {
                var saved:Object = rangeOriginals[i];
                if (saved.action == null) continue;
                // A native refresh after our last frame already supplies the restored value.
                if (saved.action.range === 20000) saved.action.range = saved.range;
                saved.action = null;
            }
        }

        private function applyInfiniteRange():void {
            var world:Object = game == null ? null : game.world;
            var actions:Object = world == null || world.actions == null ? null : world.actions.active;
            var i:int;
            var j:int;
            var saved:Object;
            // Retire identities before reusing their records; slots may move between skills.
            for (i = 0; i < rangeOriginals.length; i++) {
                saved = rangeOriginals[i];
                if (saved.action == null) continue;
                var present:Boolean = false;
                for (j = 0; actions != null && j <= 5; j++) {
                    if (actions[j] === saved.action) present = true;
                }
                if (!present) {
                    if (saved.action.range === 20000) saved.action.range = saved.range;
                    saved.action = null;
                }
            }
            if (actions == null) return;
            for (i = 0; i <= 5; i++) {
                var action:Object = actions[i];
                if (action == null || !("range" in action)) continue;
                var record:Object = null;
                var empty:Object = null;
                for (j = 0; j < rangeOriginals.length; j++) {
                    saved = rangeOriginals[j];
                    if (saved.action === action) record = saved;
                    else if (saved.action == null) empty = saved;
                }
                if (record == null) {
                    record = empty;
                    if (record == null) {
                        record = { action:null, range:null };
                        rangeOriginals.push(record);
                    }
                    record.action = action;
                    record.range = action.range;
                } else if (action.range !== 20000) {
                    record.range = action.range;
                }
                action.range = 20000;
            }
        }

        private function aqSetInfiniteRangeEnabled(enabled:Boolean, maintain:Boolean = false):String {
            try {
                if (rangeRoot != null && (!enabled || rangeRoot !== game)) {
                    rangeRoot.removeEventListener(Event.ENTER_FRAME, onInfiniteRangeFrame);
                    rangeRoot = null;
                }
                // Legacy bot/Maid calls apply once; they must not disarm an Options watcher.
                if (!enabled) rangeEnabled = false;
                else if (maintain) rangeEnabled = true;
                if (rangeEnabled && game != null && rangeRoot == null) {
                    rangeRoot = game;
                    rangeRoot.addEventListener(Event.ENTER_FRAME, onInfiniteRangeFrame, false, -2147483648, true);
                }
                if (enabled) applyInfiniteRange();
                else restoreInfiniteRange();
            } catch (e:Error) {
                return jsonError(e);
            }
            return toJson(enabled);
        }

        private function onInfiniteRangeFrame(event:Event):void {
            if (!rangeEnabled) return;
            try { applyInfiniteRange(); }
            catch (e:Error) { }
        }

        private function aqSetWalkSpeedEnabled(enabled:Boolean, speed:Number):String {
            if (enabled && !isFinite(speed)) return jsonError(new Error('walk speed must be finite'));
            walkSpeed = enabled ? Math.max(1, Math.min(99, Math.floor(speed))) : 8;
            walkSpeedEnabled = enabled;
            if (walkRoot != null && (!enabled || walkRoot !== game)) {
                walkRoot.removeEventListener(Event.ENTER_FRAME, onWalkSpeedFrame);
                walkRoot = null;
            }
            if (enabled && game != null && walkRoot == null) {
                walkRoot = game;
                walkRoot.addEventListener(Event.ENTER_FRAME, onWalkSpeedFrame, false, -2147483648, true);
            }
            if (enabled) onWalkSpeedFrame(null);
            else {
                try { if (game != null && game.world != null) game.world.WALKSPEED = 8; }
                catch (e:Error) { }
            }
            return toJson(enabled);
        }

        private function onWalkSpeedFrame(event:Event):void {
            if (!walkSpeedEnabled) return;
            try {
                // World.cellSetup resets speed; read the current world after the game's frame handlers.
                var world:Object = game == null ? null : game.world;
                if (world != null) world.WALKSPEED = walkSpeed;
            } catch (e:Error) {
                // A world being replaced is retried on the next frame while enabled.
            }
        }

        private function aqSetSkipCutscenesEnabled(enabled:Boolean):String {
            if (skipCutscenes == enabled && (!enabled || skipRoot === game)) return toJson(enabled);
            skipCutscenes = enabled;
            skipScene = null;
            skipObserved = null;
            skipMovie = null;
            if (skipRoot != null) {
                skipRoot.removeEventListener(Event.ENTER_FRAME, onSkipCutsceneFrame);
                skipRoot = null;
            }
            if (enabled && game != null) {
                skipRoot = game;
                var world:Object = game.world;
                var handler:Object = world == null ? null : world.cHandle;
                skipObserved = { world:world, map:world == null ? null : world.map, handler:handler,
                    frame:world == null ? null : world.strFrame, children:game.mcExtSWF.numChildren };
                // INIT and the overlay callback can finish before our first frame.
                if (handler != null && ("isPending" in handler) && ("transfer" in handler) && handler.isPending()) {
                    skipScene = skipObserved;
                }
                // Flash still invokes listeners removed during dispatch; let game callbacks finish first.
                skipRoot.addEventListener(Event.ENTER_FRAME, onSkipCutsceneFrame, false, -2147483648, true);
            }
            skipLast = enabled ? 'armed' : 'off';
            return toJson(enabled);
        }

        /** What the watcher currently sees, for the Options log when a scene still plays. */
        private function aqGetSkipCutscenesStatus():String {
            var status:Object = {
                armed: skipCutscenes,
                game: game != null,
                world: false,
                handler: false,
                pending: false,
                history: 0,
                tracked: skipScene != null,
                children: -1,
                mapReady: false,
                transfers: skipTransfers,
                last: skipLast
            };
            try {
                var world:Object = game == null ? null : game.world;
                status.world = world != null;
                var handler:Object = world == null ? null : world.cHandle;
                status.handler = handler != null;
                status.pending = handler != null && handler.isPending();
                status.mapReady = world != null && world.map != null && !world.mapLoadInProgress;
            } catch (e:Error) {
            }
            try {
                status.children = game == null ? -1 : game.mcExtSWF.numChildren;
            } catch (e2:Error) {
            }
            try {
                var history:Object = game == null ? null : game.ldrMC.history;
                for (var key:String in history) {
                    if (history[key].dest === game.mcExtSWF) status.history++;
                }
            } catch (e3:Error) {
            }
            return toJson(status);
        }

        // Audited cached stock endings; provenance and native callbacks live in the cutscene fixtures.
        private function cachedCutsceneExit(scene:Object, movie:Object):int {
            var url:String = movie.loaderInfo == null ? '' : movie.loaderInfo.url;
            var match:Array = /^https?:\/\/[^\/?#]+(\/[^?#]*)(?:[?#]|$)/i.exec(url);
            if (match == null) return 0;
            switch (match[1] + ':' + getQualifiedClassName(scene) + ':' + scene.totalFrames) {
                case '/game/gamefiles/maps/watchtower/Cutscene-ChaosIsComing-1-r1.swf:Cutscene_fla::Item3_3_Item2_2_intro2_1:1960': return 1960;
                case '/game/gamefiles/maps/TheSpan/Cutscene-TheSpan-01.swf:Cutscene_fla::Item3_3_Item2_2_intro2_1:392': return 375;
                case '/game/gamefiles/maps/Dwarfhold/Cutscene-Vath1-2023.swf:Cutscene_fla::intro2_1:683': return 682;
                case '/game/gamefiles/maps/Dwarfhold/Cutscene-Vath5-2023.swf:Cutscene_fla::intro2_1:677': return 677;
                case '/game/gamefiles/maps/Yokai/Cutscene-Yokai-Kitsune-6r1.swf:Cutscene_fla::intro2_1:169': return 169;
                case '/game/gamefiles/maps/Yokai/Cutscene-Yokai-2a.swf:Cutscene_fla::intro2_1:288': return 288;
                case '/game/gamefiles/maps/Yokai/Cutscene-Yokai-3a-Ryoku.swf:Cutscene_fla::cutsceneryoku_1:623': return 623;
                case '/game/gamefiles/maps/Dwarfhold/Cutscene-Vath2-2023.swf:Cutscene_fla::intro2_1:497': return 496;
                case '/game/gamefiles/maps/Yokai/Cutscene-Yokai-1a.swf:Cutscene_fla::Map1_2_intro2_1:177': return 177;
                case '/game/gamefiles/maps/Dwarfhold/Cutscene-Captured-19Jul18.swf:Cutscene_fla::cutscene1_1:255': return 255;
                case '/game/gamefiles/maps/Dwarfhold/Cutscene-VathShowdown-2023.swf:Cutscene_fla::cutscene1_1:292': return 292;
            }
            return 0;
        }

        private function onSkipCutsceneFrame(event:Event):void {
            if (!skipCutscenes || game == null) return;
            try {
                if (game.mcExtSWF.numChildren == 0) skipMovie = null;
                var world:Object = game.world;
                var handler:Object = world == null ? null : world.cHandle;
                if (skipScene != null && (skipScene.world !== world || skipScene.handler !== handler ||
                    world == null || skipScene.map !== world.map)) skipScene = null;
                var pending:Boolean = handler != null && ("isPending" in handler) &&
                    ("transfer" in handler) && handler.isPending();
                // A reused handler can finish its overlay poll between watcher frames.
                var moved:Boolean = skipObserved != null && skipObserved.world === world && world != null &&
                    skipObserved.map === world.map && skipObserved.handler === handler &&
                    skipObserved.children == 0 && skipObserved.frame !== world.strFrame;
                skipObserved = { world:world, map:world == null ? null : world.map, handler:handler,
                    frame:world == null ? null : world.strFrame, children:game.mcExtSWF.numChildren };
                if (pending || (moved && handler != null && ("transfer" in handler) && game.mcExtSWF.numChildren > 0)) {
                    skipScene = skipObserved;
                }
                var loading:Boolean = false;
                var history:Object = game.ldrMC == null ? null : game.ldrMC.history;
                for (var key:String in history) {
                    if (history[key].dest === game.mcExtSWF) loading = true;
                }
                if (skipScene != null && !loading && world.map != null && !world.mapLoadInProgress) {
                    skipScene = null;
                    handler.transfer();
                    skipTransfers++;
                    skipLast = 'exited';
                } else {
                    skipLast = loading ? 'loading' : (skipScene != null ? 'waiting map' : 'idle');
                }
                // Late enable/new maps have no observed transition: use the movie's own skip exit.
                if (game.mcExtSWF.numChildren > 0) {
                    if (skipScene != null) return;
                    for (var i:int = 0; i < game.mcExtSWF.numChildren; i++) {
                        var movie:Object = game.mcExtSWF.getChildAt(i);
                        var scene:Object = movie != null && ("CS" in movie) ? movie.CS : null;
                        if (scene == null || !("currentLabels" in scene)) continue;
                        var exitFrame:Object = null;
                        for (var j:int = 0; j < scene.currentLabels.length; j++) {
                            var label:Object = scene.currentLabels[j];
                            if (label.name == 'Skipped') exitFrame = label.name;
                        }
                        // Some stock movies have no skip label, or end before totalFrames.
                        var legacyFrame:int = exitFrame == null ? cachedCutsceneExit(scene, movie) : 0;
                        var legacy:Boolean = legacyFrame > 0;
                        if (legacy) exitFrame = legacyFrame;
                        if (exitFrame == null) continue;
                        // INIT can attach before initialization or the final frame has downloaded.
                        if (!loading && world != null && world.map != null && !world.mapLoadInProgress &&
                            scene.currentFrame > 1 && (!legacy || scene.framesLoaded == scene.totalFrames)) {
                            if (skipMovie !== scene) {
                                if (("rootClass" in scene) && scene.rootClass == null) scene.rootClass = game;
                                skipMovie = scene;
                                scene.gotoAndPlay(exitFrame);
                            }
                        }
                        skipLast = 'movie exit';
                        return;
                    }
                    // Unknown movies may own the only room/map exit; let their native ending run.
                    skipLast = 'unrecognized movie';
                }
            } catch (error:Error) {
                aqSetSkipCutscenesEnabled(false);
                emit('error', 'Skip Cutscenes disabled: ' + error.message);
            }
        }

        /** Read a dot-path on the game, as JSON. The reference's getGameObject. */
        private function aqGetGameObject(path:String):String {
            var out:String;
            try {
                out = toJson(resolve(path));
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * Read a dot-path whose first part is a class in the game's domain, so static and
         * class-level access works too - the reference's getGameObjectS. The longest prefix that
         * is a definition is resolved through the domain; the rest is property traversal.
         */
        private function aqGetGameObjectS(path:String):String {
            var out:String;
            try {
                out = toJson(resolveStatic(path));
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /** Write a value at a dot-path on the game. The reference's setGameObject. */
        private function aqSetGameObject(path:String, value:Object):String {
            var out:String;
            try {
                var parts:Array = String(path).split('.');
                var parent:Object = walk(game, parts.slice(0, parts.length - 1));
                if (parent == null) throw new Error('no object at ' + path);
                parent[parts[parts.length - 1]] = value;
                out = toJson(parent[parts[parts.length - 1]]);
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /** Call a function by dot-path with arguments. The reference's callGameFunction. */
        private function aqCallGameFunction(path:String, ...args):String {
            return invoke(path, args);
        }

        /** The zero-argument variant, which the reference keeps separate. */
        private function aqCallGameFunction0(path:String):String {
            return invoke(path, []);
        }

        /**
         * Existence probe: distinguishes "absent" from "is null" without throwing, which is why
         * the reference keeps it apart from a read.
         */
        private function aqIsNull(path:String):String {
            var missing:Boolean;
            try {
                missing = resolve(path) == null;
            } catch (e:Error) {
                missing = true;
            }
            return missing ? 'true' : 'false';
        }

        /**
         * Hand a frame to the client as if the server had sent it. The reference reaches the
         * game's own SFS extension handler through the shared domain and calls handleMessage on it.
         *
         * shortcut: the handler's exact signature could not be verified offline (the reference
         * decompile was not available here), so the one-argument shape is tried first and the
         * type-carrying shape only if that throws - a failed call has no effect, where guessing
         * wrong twice could. Verify against a live client (docs/FLASH_CHECKLIST.md) and drop the
         * second shape once the real one is known.
         */
        private function aqSendClientPacket(packet:String, type:String):String {
            var out:String;
            try {
                var handlerClass:Class = domain.getDefinition(
                    'it.gotoandplay.smartfoxserver.handlers.ExtHandler') as Class;
                if (handlerClass == null) throw new Error('no ExtHandler in the game domain');
                var handler:Object = new handlerClass();
                try {
                    handler.handleMessage(String(packet));
                } catch (first:Error) {
                    handler.handleMessage(String(type), String(packet));
                }
                out = 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * The event channel back to the client: the movie queues what happened and the caller
         * drains it. Pull rather than a SWF-to-page call, because only the page-to-SWF direction
         * is measured to work under the bundled Ruffle runtime here.
         */
        private function aqPollEvents():String {
            var drained:Array = events;
            events = [];
            return toJson(drained);
        }

        // ------------------------------------------------------- the live-object calls (#49)

        // Six of the reference loader's helpers hand the game a live ActionScript object - an
        // Avatar to world.setTarget, an action object to world.testAction. Those objects cannot
        // cross ExternalInterface, and they do not have to: the JSON boundary is the page <-> this
        // movie hop, while the game's classes live in THIS movie's own ApplicationDomain (see
        // loadGame), so an object resolved here IS the game's object and can be passed to a game
        // method in-domain, exactly as the reference's own loader does it. Each callback below is
        // therefore the reference's body with the primitive the caller can carry as its argument.
        //
        // The monsters and skills are resolved by calling the game's OWN accessors rather than by
        // walking its members by hand, and the target is set by calling world.setTarget rather
        // than by assigning myAvatar.target: setTarget is where the game keeps its own guards -
        // the caroling-map early return for a non-player target (World.as 8374) and the user's
        // bUntargetSelf preference (8381) - so calling it is what reproduces them.

        /** The live world object. Resolved through the same dot-path reader the callbacks use. */
        private function world():Object {
            var w:Object = resolve('world');
            if (w == null) throw new Error('the game has no world yet');
            return w;
        }

        /**
         * World.as GetMonsterByName: the first living monster in the player's own cell whose name
         * plate contains the want (or the want is "*"), walked in the game's own order.
         */
        private function monsterByName(name:String):Object {
            var want:String = String(name).toLowerCase();
            var w:Object = world();
            var list:Object = w.getMonstersByCell(w.strFrame);
            for each (var monster:Object in list) {
                var clip:Object = monster.pMC;
                if (clip != null) {
                    var plate:Object = clip.pname;
                    var named:String = String(plate.ti.text).toLowerCase();
                    if ((named.indexOf(want) > -1 || name == '*') &&
                        Number(monster.dataLeaf.intState) > 0) {
                        return monster;
                    }
                }
            }
            return null;
        }

        /**
         * World.as GetMonsterByMonMapId: the same walk, matched on dataLeaf.MonMapID. The loader
         * does not lower-case this one, because the id is compared as written.
         */
        private function monsterByMonMapId(id:String):Object {
            var want:String = String(id);
            var w:Object = world();
            var list:Object = w.getMonstersByCell(w.strFrame);
            for each (var monster:Object in list) {
                var clip:Object = monster.pMC;
                if (clip != null) {
                    var monMapId:String = String(monster.dataLeaf.MonMapID);
                    if ((monMapId.indexOf(want) > -1 || id == '*') &&
                        Number(monster.dataLeaf.intState) > 0) {
                        return monster;
                    }
                }
            }
            return null;
        }

        /** world.actions.active[parseInt(index)], the live action object the loader works on. */
        private function actionAt(index:String):Object {
            var parsed:Number = parseInt(String(index));
            var actions:Object = world().actions;
            // The loader reads the member without a guard and faults on a missing index. An
            // unparsable index is refused here rather than coerced: int(NaN) is 0, and casting
            // whatever happens to sit in slot 0 is a worse answer than saying the index is wrong.
            var action:Object = isNaN(parsed) ? null : actions.active[int(parsed)];
            if (action == null) throw new Error('the game has no skill at index ' + index);
            return action;
        }

        /**
         * The loader's own IsSkillReady (Player.as 106), private to its Player class so there is
         * no game member to call: the greater of the global cooldown left and this skill's own,
         * both scaled by the avatar's haste. It also consumes the action's OldCD, which is what
         * the game sets when a packet resets a cooldown (Game.as 4310) - dropping that would make
         * this disagree with the reference on the frame after a reset.
         */
        private function skillReady(action:Object):int {
            var w:Object = world();
            var now:Number = new Date().getTime();
            var haste:Number = 1 - Math.min(Math.max(Number(w.myAvatar.dataLeaf.sta.$tha), -1), 0.5);
            var cd:Number;
            if (action.OldCD != null) {
                cd = Math.round(Number(action.OldCD) * haste);
                delete action.OldCD;
            } else {
                cd = Math.round(Number(action.cd) * haste);
            }
            var global:Number = Number(w.GCD) - (now - Number(w.GCDTS));
            if (global < 0) global = 0;
            var own:Number = cd - (now - Number(action.ts));
            if (own < 0) own = 0;
            return Math.max(global, own);
        }

        // What World.testAction did with a skill, for callers that must react to a refusal. The
        // game answers nothing, so the outcome is read from the live action's own lock field:
        // World.getActionResult sets it when a packet goes out, and testAction leaves it alone
        // when the cast is refused (out of range, no mana, or stunned).
        private static const CAST_DONE:String = 'cast';
        private static const CAST_BLOCKED:String = 'blocked';
        private static const CAST_NOT_READY:String = 'not-ready';
        private static const CAST_REFUSED:String = 'refused';

        /**
         * Player.ForceUseSkill's guard, with the game's answer made explicit. `action.lock` is
         * set by World.getActionResult only when it sends the skill's packet, so a still-unlocked
         * action after testAction means the game refused the cast rather than started it.
         */
        private function castSkill(index:String):String {
            var action:Object = actionAt(index);
            if (Boolean(action.lock)) return CAST_BLOCKED;
            if (skillReady(action) != 0 || !Boolean(action.isOK) || Boolean(action.skillLock)) {
                return CAST_NOT_READY;
            }
            world().testAction(action);
            return Boolean(action.lock) ? CAST_DONE : CAST_REFUSED;
        }

        /** Player.ForceUseSkill: cast this skill only when it is ready, unlocked and known. */
        private function forceUseSkillAt(index:String):Boolean {
            return castSkill(index) == CAST_DONE;
        }

        /**
         * Player.AttackMonster: setTarget then approachTarget, both and in that order, as the
         * loader writes them. A name no monster answers to is a no-op there and is a no-op here.
         * With the automatic basic attack off the approach only walks: the skill the caller casts
         * next leads, and the game's own post-skill basic follows it.
         */
        private function aqAttackMonster(name:String, basicAttack:Boolean = true):String {
            var out:String;
            try {
                var monster:Object = monsterByName(String(name));
                if (monster != null) attackResolvedMonster(monster, basicAttack);
                out = 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * The loader's approach without its swing: World.approachTarget calls
         * testAction(getAutoAttack()) itself when the target is already in range, and
         * cancelAutoAttack only resets the timer, so the packet is already gone. Holding the auto
         * attack action's lock for the length of the call lets the walk happen with no packet; the
         * lock is restored before the caller casts, so the game's own post-skill basic still comes.
         */
        private function approachTargetWithoutAttack():void {
            var w:Object = world();
            var auto:Object = w.getAutoAttack();
            var wasLocked:Boolean = auto != null && Boolean(auto.lock);
            if (auto != null && !wasLocked) auto.lock = true;
            try {
                w.approachTarget();
            } finally {
                if (auto != null && !wasLocked) auto.lock = false;
            }
            w.cancelAutoAttack();
        }

        /** Set a resolved monster and start the loader's approach, with or without a swing. */
        private function attackResolvedMonster(monster:Object, basicAttack:Boolean):void {
            var w:Object = world();
            w.setTarget(monster);
            if (basicAttack) w.approachTarget();
            else approachTargetWithoutAttack();
        }

        /**
         * Player.AttackMonsterByMonMapId: the same two calls, resolved by MonMapID instead.
         * The basic-attack flag is the name path's: off walks without starting a swing.
         */
        private function aqAttackMonsterByMonMapId(id:String, basicAttack:Boolean = true):String {
            var out:String;
            try {
                var monster:Object = monsterByMonMapId(String(id));
                if (monster != null) attackResolvedMonster(monster, basicAttack);
                out = 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * Player.ForceUseSkill, the callback half. A cast the loader decides not to make - a
         * skill on cooldown, locked, or one the game has not unlocked - answers ok, because
         * refusing to act is what that body does.
         * Conditional spam opts into a Boolean result so a refusal cannot complete its first cast.
         */
        private function aqForceUseSkill(index:String, confirm:Boolean = false):String {
            var out:String;
            try {
                var used:Boolean = forceUseSkillAt(String(index));
                out = confirm ? (used ? 'true' : 'false') : 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * Player.UseSkill, branch for branch in the loader's own order: a self-targeted or
         * friendly skill is cast outright; a self target is dropped by assigning null (which is
         * what the loader does here, not cancelTarget); otherwise the avatar walks into range and
         * the cast is forced.
         * With the automatic basic attack off the cast leads: approachTarget starts a basic
         * attack of its own, while the skill's acknowledgement starts the one basic the game
         * sends after an offensive cast - the order a manual skill press produces. The walk only
         * runs when the game refused the cast (out of range, no mana or stunned); in range the
         * quiet approach is a no-op.
         */
        private function aqUseSkill(index:String, basicAttack:Boolean = true, confirm:Boolean = false):String {
            var out:String;
            try {
                var w:Object = world();
                var action:Object = actionAt(String(index));
                var used:Boolean = false;
                var outcome:String;
                if (action.tgt == 's' || action.tgt == 'f') {
                    used = forceUseSkillAt(String(index));
                } else if (w.myAvatar.target == w.myAvatar) {
                    w.myAvatar.target = null;
                } else if (w.myAvatar.target != null && Number(w.myAvatar.target.dataLeaf.intHP) > 0) {
                    if (basicAttack) {
                        w.approachTarget();
                        used = forceUseSkillAt(String(index));
                    } else {
                        // Stop the loop first so the cast's own acknowledgement starts the one
                        // basic attack the game sends after a skill.
                        w.cancelAutoAttack();
                        outcome = castSkill(String(index));
                        used = outcome == CAST_DONE;
                        if (outcome == CAST_REFUSED) approachTargetWithoutAttack();
                        w.cancelAutoAttack();
                    }
                }
                out = confirm ? (used ? 'true' : 'false') : 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * Player.CancelTargetSelf: cancel only when the avatar is targeting itself. The compare is
         * between the live objects, which is the whole reason this cannot be a page-side test.
         */
        private function aqCancelTargetSelf():String {
            var out:String;
            try {
                var w:Object = world();
                if (w.myAvatar.target == w.myAvatar) w.cancelTarget();
                out = 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        /**
         * Player.SetTargetPvP: take a same-cell, living avatar on another PvP team as the target
         * when nothing is targeted, and the named one when the name is given. The loader's own
         * two conditions are kept as written, including the second one's read of the *current*
         * target - which is how it avoids re-targeting the player it already holds.
         */
        private function aqSetTargetPvP(username:String):String {
            var out:String;
            try {
                var w:Object = world();
                var want:String = username == null ? null : String(username);
                var avatars:Object = w.avatars;
                var myLeaf:Object = w.myAvatar.dataLeaf;
                for (var uid:* in avatars) {
                    var avatar:Object = avatars[uid];
                    var leaf:Object = avatar.dataLeaf;
                    if (leaf != null && leaf.strFrame == w.strFrame &&
                        leaf.pvpTeam != myLeaf.pvpTeam &&
                        !avatar.isMyAvatar &&
                        Number(leaf.intState) > 0) {
                        if (w.myAvatar.target == null) w.setTarget(avatar);
                        if (want != null) {
                            var held:Object = w.myAvatar.target;
                            // The loader dereferences the target here with no guard, which faults
                            // whenever nothing is targeted (its first branch declined - caroling,
                            // or the user's own bUntargetSelf) or the target is a monster, whose
                            // dataLeaf carries strMonName and no strUsername. Both mean "this
                            // avatar is not the one being held", so they are read that way instead
                            // of faulting: the scan exists to pick a PvP target, and refusing to
                            // do it because the player happened to hold a monster is not the aim.
                            var heldName:String = '';
                            if (held != null && held.dataLeaf != null &&
                                held.dataLeaf.strUsername != null) {
                                heldName = String(held.dataLeaf.strUsername).toLowerCase();
                            }
                            if (String(leaf.strUsername).toLowerCase() == want.toLowerCase() &&
                                heldName != want.toLowerCase()) {
                                w.setTarget(avatar);
                            }
                        }
                    }
                }
                out = 'ok';
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        private function aqGetItemTree():String {
            try {
                var rows:Array = [];
                for each (var item:Object in world().invTree) rows.push(item);
                return JSON.stringify(rows);
            } catch (e:Error) {
                return jsonError(e);
            }
            return '[]';
        }

        /** World.as RejectDrop: false means the relay beat the stock drop UI to this call. */
        private function aqRejectDrop(name:String, id:String):String {
            try {
                var w:Object = world();
                if (game.litePreference.data.bCustomDrops) {
                    var ui:Object = game.cDropsUI;
                    if (ui == null || w.invTree[id] == null) return 'false';
                    for (var j:int = 0; j < ui.invTree.length; j++) {
                        if (String(ui.invTree[j].ItemID) == id) {
                            ui.onBtNo(w.invTree[id]);
                            return 'true';
                        }
                    }
                    return 'false';
                }
                var stack:Object = game.ui.dropStack;
                var removed:Boolean = false;
                // Walk backwards so removing adjacent matches cannot skip a child.
                for (var i:int = stack.numChildren - 1; i >= 0; i--) {
                    var clip:Object = stack.getChildAt(i);
                    if (getQualifiedClassName(clip) == 'DFrame2MC' &&
                        !clip.isClosing && clip.fData != null && String(clip.fData.ItemID) == id) {
                        stack.removeChild(clip);
                        removed = true;
                    }
                }
                if (removed) game.cleanDropStack();
                return removed ? 'true' : 'false';
            } catch (e:Error) {
                return jsonError(e);
            }
            return 'false';
        }

        // ---------------------------------------------------------------- reading and writing

        private function resolve(path:String):Object {
            if (game == null) throw new Error('the game is not loaded yet');
            if (path == null || path === '') return game;
            return walk(game, String(path).split('.'));
        }

        private function resolveStatic(path:String):Object {
            var parts:Array = String(path).split('.');
            var start:Object = null;
            var used:int = 0;
            for (var i:int = parts.length; i > 0; i--) {
                var candidate:String = parts.slice(0, i).join('.');
                if (domain.hasDefinition(candidate)) {
                    start = domain.getDefinition(candidate);
                    used = i;
                    break;
                }
            }
            if (start == null) throw new Error('no class in the game domain for ' + path);
            if (used === parts.length) return start;
            return walk(start, parts.slice(used));
        }

        /** Follow a chain of property names, answering null for the first one that is absent. */
        private function walk(from:Object, parts:Array):Object {
            var current:Object = from;
            for (var i:int = 0; i < parts.length && current != null; i++) {
                current = current[parts[i]];
            }
            return current;
        }

        private function invoke(path:String, args:Array):String {
            var out:String;
            try {
                var parts:Array = String(path).split('.');
                var owner:Object = parts.length > 1 ? walk(game, parts.slice(0, parts.length - 1)) : game;
                if (owner == null) throw new Error('no object at ' + path);
                var name:String = parts[parts.length - 1];
                if (!(name in owner)) throw new Error('no member ' + name + ' at ' + path);
                out = toJson(owner[name].apply(owner, args));
            } catch (e:Error) {
                out = jsonError(e);
            }
            return out;
        }

        // ---------------------------------------------------------------- loading the game

        private function resolveThenLoad():void {
            // shortcut: Loader4 is the current Artix launcher entry; use the launcher config if
            // Artix changes this path.
            loadGameLoader(base + 'gamefiles/Loader4.swf?ver=b');
        }

        private function loadGameLoader(url:String):void {
            emit('load', 'loading the game loader');
            gameLoader = new Loader();
            gameLoader.contentLoaderInfo.addEventListener(Event.COMPLETE, onLoaderComplete);
            gameLoader.contentLoaderInfo.addEventListener(IOErrorEvent.IO_ERROR, function (e:Event):void {
                stopGameRootWait();
                emit('error', 'could not load ' + url);
            });
            gameLoader.contentLoaderInfo.addEventListener(SecurityErrorEvent.SECURITY_ERROR, function (e:Event):void {
                stopGameRootWait();
                emit('error', 'denied loading ' + url + ' - page, bridge and game must share one origin');
            });
            // Put Loader4 on stage before its first frame so its stage-dependent startup works.
            try {
                addChild(gameLoader);
                // Loader4 loads the game into ApplicationDomain.currentDomain itself.
                gameLoader.load(new URLRequest(url), new LoaderContext(false, ApplicationDomain.currentDomain));
            } catch (e:Error) {
                stopGameRootWait();
                emit('error', 'bad game loader url ' + url + ': ' + e.message);
            }
        }

        private function onLoaderComplete(e:Event):void {
            var content:Object = gameLoader.content;
            emit('load', 'loader ready ' + getQualifiedClassName(content));
            if (captureGameRoot()) return;

            // Loader4 loads the current Game*.swf asynchronously and exposes its root as `Game`.
            // It may not load that SWF until after the user signs in on Loader4's login screen.
            gameRootWait = new Timer(1000);
            gameRootWait.addEventListener(TimerEvent.TIMER, waitForGameRoot);
            gameRootWait.start();
        }

        private function waitForGameRoot(e:TimerEvent):void {
            captureGameRoot();
        }

        private function captureGameRoot():Boolean {
            var candidate:Object = null;
            try {
                // Use the same longest-domain-prefix lookup as getGameObjectS; Loader4.Game may
                // be only a placeholder, and Game.root is not itself a class named Game.
                candidate = resolveStatic('Game.root');
            } catch (e:Error) {
                candidate = null;
            }
            if (candidate == null) {
                // Loader4 may not expose Game; the shared-domain root can arrive later.
                var loader:Object = gameLoader == null ? null : gameLoader.content;
                try {
                    candidate = loader == null ? null : loader['Game'];
                } catch (e2:Error) {
                    candidate = null;
                }
            }
            if (candidate == null) return false;

            // Login and server screens can have a Game root before its live world is ready.
            try {
                if (candidate['world'] == null) return false;
            } catch (e:Error) {
                return false;
            }

            game = candidate;
            if (rangeEnabled) aqSetInfiniteRangeEnabled(true, true);
            if (walkSpeedEnabled || walkRoot != null) aqSetWalkSpeedEnabled(walkSpeedEnabled, walkSpeed);
            aqSetSkipCutscenesEnabled(skipCutscenes);
            stopGameRootWait();
            emit('load', 'loaded ' + getQualifiedClassName(game));
            emit('ready', 'game root available');
            return true;
        }

        private function stopGameRootWait():void {
            if (gameRootWait == null) return;
            gameRootWait.stop();
            gameRootWait.removeEventListener(TimerEvent.TIMER, waitForGameRoot);
            gameRootWait = null;
        }

        // ---------------------------------------------------------------- helpers

        private function emit(type:String, value:String):void {
            if (events.length >= MAX_EVENTS) events.shift();
            events.push({ t: type, v: value });
        }

        private function toJson(value:Object):String {
            var out:String = 'null';
            if (value == null) return out;
            try {
                out = JSON.stringify(value);
            } catch (e:Error) {
                // A live game object can hold cycles and functions, which JSON cannot express.
                out = '"' + String(value).replace(/"/g, '\\"') + '"';
            }
            return out;
        }

        private function jsonError(e:Error):String {
            return JSON.stringify({ error: e.message });
        }
    }
}
