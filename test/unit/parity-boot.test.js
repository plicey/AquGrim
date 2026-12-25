// The integrated client must boot the real game from its own loopback origin, with the bridge SWF
// served from that same origin - same-origin is what makes the bridge legal at all (#7/#8).
// A real origin proxy and a stand-in upstream, so the chain is exercised over sockets.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { bootClient } = require('../helpers/client-context.js');
const { createOriginProxy } = require('../../res/platform/origin-proxy.js');
const bridgeCallbacks = require('../../src/client/bridge-callbacks.js');

const REPO = path.join(__dirname, '../..');
const CLIENT = path.join(REPO, 'src/client');

function get(url) {
  return new Promise(function (resolve, reject) {
    http
      .get(url, function (res) {
        const chunks = [];
        res.on('data', function (c) {
          chunks.push(c);
        });
        res.on('end', function () {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      })
      .on('error', reject);
  });
}

test('the client boots the game from its own origin, with the bridge served there too', async function () {
  const upstreamSeen = [];
  const upstream = http.createServer(function (req, res) {
    upstreamSeen.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/x-shockwave-flash' });
    res.end('CWS');
  });
  await new Promise(function (resolve) {
    upstream.listen(0, '127.0.0.1', resolve);
  });
  const upstreamOrigin = 'http://127.0.0.1:' + upstream.address().port;

  const bridgeModule = require(path.join(CLIENT, 'game-origin.js'));
  const files = bridgeModule.files();
  assert.ok(files && Object.keys(files).length, 'the client must serve the bridge SWF itself');
  Object.keys(files).forEach(function (localPath) {
    assert.ok(fs.existsSync(files[localPath]), 'missing file for ' + localPath);
  });

  let proxy = null;
  let booted = null;
  try {
    booted = await bootClient({
      appVersion: '2.0.0',
      deps: {
        startGameOrigin: function (declared) {
          proxy = createOriginProxy({
            routes: declared.routes.map(function (route) {
              return { prefix: route.prefix, origin: upstreamOrigin };
            }),
            files: declared.files,
            log: function () {}
          });
          return proxy.listen(0);
        },
        getGameWindow: function () {
          return null;
        },
        executeJavaScript: function () {
          return Promise.resolve(null);
        }
      }
    });
    const baseUrl = 'http://127.0.0.1:' + proxy.port;
    assert.strictEqual(baseUrl.indexOf('http://127.0.0.1:'), 0, baseUrl);
    const state = booted.state;
    const steering = state.packetSteering[0];
    assert.deepStrictEqual(steering.urls, [
      '*://game.aq.com/game/api/login/now*',
      '*://game.aq.com/game/api/data/servers*'
    ]);
    assert.strictEqual(steering.policyDomain, '127.0.0.1');

    // The bridge SWF is served from the same origin as Loader4 and the game's own paths: that is
    // the property the whole bridge rests on.
    const bridgePath = Object.keys(files)[0];
    const bridge = await get(baseUrl + bridgePath);
    assert.strictEqual(bridge.status, 200, 'the bridge SWF must be served from the origin');
    assert.ok(bridge.body.length > 500, 'a real movie, not a placeholder');
    assert.ok(/^CWS|^FWS|^ZWS/.test(bridge.body.toString('latin1').slice(0, 3)), 'served bytes must be a SWF');
    assert.strictEqual(
      bridge.headers['content-type'],
      'application/x-shockwave-flash',
      'Flash is served its own content type, not the page one'
    );

    // Loader4 comes from the same origin, proxied upstream alongside the bridge.
    const loader = await get(baseUrl + '/game/gamefiles/Loader4.swf?ver=b');
    assert.strictEqual(loader.status, 200);
    assert.ok(upstreamSeen.indexOf('/game/gamefiles/Loader4.swf?ver=b') !== -1);

    // PPAPI Flash can resolve the bridge's base to the loopback root, so Loader4 asks for the
    // gamefiles root instead: it must reach the game host's real path, not a 301 off loopback.
    const rooted = await get(baseUrl + '/gamefiles/Loader4.swf?ver=b');
    assert.strictEqual(rooted.status, 200);
    assert.ok(
      upstreamSeen.indexOf('/game/gamefiles/Loader4.swf?ver=b') !== -1,
      'the root-level gamefiles path must mirror the game host path: ' + upstreamSeen.join(', ')
    );
    assert.ok(baseUrl.indexOf('127.0.0.1') !== -1);
  } finally {
    if (proxy) await proxy.close();
    // The stand-in upstream is the test's own server: leaving it listening keeps the whole
    // suite's process alive after the last test, so it closes here.
    await new Promise(function (resolve) {
      upstream.close(resolve);
    });
  }
});

test('the bridge starts Artix Loader4 so it can initialize the current game', function () {
  const source = fs.readFileSync(path.join(CLIENT, 'bridge/AquaBridge.as'), 'utf8');

  // Loader4 performs startup and resolves the current game file itself. Loading Game*.swf
  // directly leaves it on its first frame without the login screen.
  assert.ok(/gamefiles\/Loader4\.swf\?ver=b/.test(source), 'the bridge must start Loader4');
  assert.ok(!/api\/data\/gameversion/.test(source), 'the bridge must not bypass Loader4 startup');
  assert.ok(!/Game\d+r\d+\.swf/.test(source), 'the current game file stays runtime-selected');

  // The base comes from where the movie itself was served, because the platform's wrapper passes
  // `base` as an <object> param and not as a flashvar: a bridge that read it from
  // loaderInfo.parameters would never find the game.
  assert.ok(/loaderInfo\.url/.test(source), 'the bridge must derive its base from its own URL, not from a parameter');
  assert.ok(
    !/parameters\s*&&\s*params\.base|params\.base/.test(source),
    'the wrapper does not deliver base as a flashvar'
  );

  // Sharing the domain explicitly is the load-bearing half of the mechanism.
  assert.ok(
    /new LoaderContext\(\s*false\s*,\s*ApplicationDomain\.currentDomain\s*\)/.test(source),
    "Loader4 must share the bridge's ApplicationDomain"
  );
  assert.ok(/addChild\(gameLoader\)[\s\S]*?gameLoader\.load/.test(source), 'Loader4 must be on stage when it starts');
  assert.ok(
    /stage\.scaleMode\s*=\s*StageScaleMode\.SHOW_ALL/.test(source),
    'the game must scale with the window instead of staying at its authored size'
  );
  assert.ok(!/stage\.align\s*=/.test(source), 'the stage alignment stays at its centered default');
  assert.ok(
    /new Timer\(1000\)/.test(source) &&
      /TimerEvent\.TIMER/.test(source) &&
      !/TIMER_COMPLETE|onGameRootTimeout/.test(source),
    'the bridge must keep waiting for Game until the user signs in'
  );
  assert.ok(
    /candidate = resolveStatic\('Game\.root'\)/.test(source),
    'the bridge must resolve Game.root through the same domain lookup as static reads'
  );
  assert.ok(
    /candidate = loader == null \? null : loader\['Game'\]/.test(source),
    "Loader4's Game is only the fallback before the class loads"
  );
  assert.ok(
    /try\s*\{\s*candidate = loader == null \? null : loader\['Game'\];\s*\}\s*catch\s*\([A-Za-z_$][\w$]*:Error\)\s*\{\s*candidate = null;\s*\}/.test(
      source
    ),
    'an absent Loader4 Game property must not prevent the retry timer from starting'
  );
  assert.ok(
    /candidate\['world'\]\s*==\s*null/.test(source),
    'the bridge must wait until the live world exists before reporting ready'
  );

  // One event channel back to the plugin, and the reference loader's call names.
  [
    'getGameObject',
    'getGameObjectS',
    'setGameObject',
    'callGameFunction',
    'callGameFunction0',
    'isNull',
    'sendClientPacket'
  ].forEach(function (name) {
    assert.ok(source.indexOf("'" + name + "'") !== -1, 'the bridge must register ' + name);
  });
});

test('the bridge movie performs the six live-object calls in its own domain', function () {
  // Ticket #49. Each of these hands the game a live AS3 object, which cannot cross
  // ExternalInterface - so the movie has to resolve it and make the call itself, in the domain the
  // game's classes were loaded into. The source is checked here, and the built asset below is
  // checked for the same names, so neither half can land without the other.
  const source = fs.readFileSync(path.join(CLIENT, 'bridge/AquaBridge.as'), 'utf8');

  ['AttackMonster', 'AttackMonsterByMonMapId', 'UseSkill', 'ForceUseSkill', 'CancelTargetSelf', 'SetTargetPvP'].forEach(
    function (name) {
      assert.ok(source.indexOf("addCallback('" + name + "'") !== -1, 'the bridge must register the callback ' + name);
    }
  );

  // The object plumbing is the movie's own: it resolves through the game's accessors and calls the
  // game's own sinks, which is what makes the object the game's rather than a copy.
  assert.ok(
    /getMonstersByCell/.test(source),
    'the monster is resolved through the game own accessor, not by walking members by hand'
  );
  assert.ok(
    /\.setTarget\(/.test(source) && /\.approachTarget\(\)/.test(source),
    'setTarget then approachTarget are the two calls the loader makes, in that order'
  );
  // The order is the loader's own (Player.as 242): target first, then walk to it. Reversed, the
  // avatar walks toward whatever was targeted before. Both callbacks share this one dispatch.
  const nameAttack = source.slice(
    source.indexOf('private function aqAttackMonster('),
    source.indexOf('private function approachTargetWithoutAttack(')
  );
  assert.ok(
    nameAttack.indexOf('attackResolvedMonster(') !== -1,
    'AttackMonster must go through the shared attack dispatch'
  );
  const body = source.slice(
    source.indexOf('private function attackResolvedMonster('),
    source.indexOf('private function aqAttackMonsterByMonMapId(')
  );
  assert.ok(
    body.indexOf('.setTarget(') !== -1 &&
      body.indexOf('.approachTarget()') !== -1 &&
      body.indexOf('.setTarget(') < body.indexOf('.approachTarget()'),
    'the shared attack dispatch must set the target before it approaches'
  );
  assert.ok(
    body.indexOf('approachTargetWithoutAttack()') !== -1,
    'the shared attack dispatch must walk without sending a swing when the basic attack is off'
  );
  // Cancelling the auto attack after the approach cannot take back the packet the approach
  // already sent, so the cast has to lead when the basic attack is off. Only the game's
  // refusal status falls back to the walk; a cast that went out keeps its post-skill basic.
  const useSkill = source.slice(
    source.indexOf('private function aqUseSkill('),
    source.indexOf('private function aqCancelTargetSelf(')
  );
  const noBasicCast = useSkill.slice(useSkill.indexOf('} else {'), useSkill.lastIndexOf('w.cancelAutoAttack()'));
  assert.ok(
    noBasicCast.indexOf('castSkill(') !== -1 &&
      noBasicCast.indexOf('castSkill(') < noBasicCast.indexOf('approachTargetWithoutAttack('),
    'UseSkill with no basic attack must cast before it approaches'
  );
  assert.ok(
    noBasicCast.indexOf('CAST_DONE') !== -1 && noBasicCast.indexOf('CAST_REFUSED') !== -1,
    'UseSkill must tell a refused cast from one that went out'
  );
  const castSkill = source.slice(
    source.indexOf('private function castSkill('),
    source.indexOf('private function forceUseSkillAt(')
  );
  assert.ok(
    /action\.lock/.test(castSkill) && /CAST_DONE/.test(castSkill) && /CAST_REFUSED/.test(castSkill),
    'castSkill must read the action lock to tell a refusal from a packet'
  );
  const byIdAttack = source.slice(
    source.indexOf('private function aqAttackMonsterByMonMapId('),
    source.indexOf('private function aqForceUseSkill(')
  );
  assert.ok(
    byIdAttack.indexOf('attackResolvedMonster(') !== -1,
    'the by-id attack must take the same resolved-monster path as the name one'
  );
  assert.ok(
    /\.testAction\(/.test(source) && /actions\.active\[/.test(source),
    'the skill is the live entry of world.actions.active, handed to world.testAction'
  );

  // The caroling early return (World.as 8374) and the bUntargetSelf preference (8381) live inside
  // world.setTarget, not in the loader - so calling setTarget is what reproduces them, and writing
  // the target member directly is what would lose them.
  assert.ok(
    /addCallback\('AttackMonster', aqAttackMonster\)/.test(source),
    'the attack goes through a named callback, which is where the plumbing lives'
  );

  // The loader's own guards, which only exist on the game's side of this call: setTarget's
  // caroling-map early return and the user's bUntargetSelf preference are World.as 8374 and 8381,
  // reached by calling setTarget rather than by assigning myAvatar.target directly.
  assert.ok(
    !/myAvatar\.target\s*=\s*monster/.test(source),
    'the target is set through world.setTarget, which is where the game keeps its own guards'
  );
});

test('the built bridge asset carries the client bridge callbacks', function () {
  const asset = path.join(CLIENT, 'assets/aqua-bridge.swf');
  assert.ok(fs.existsSync(asset), 'the bridge SWF must ship with the client');

  const zlib = require('zlib');
  const raw = fs.readFileSync(asset);
  const body = raw.slice(0, 3).toString('latin1') === 'CWS' ? zlib.inflateSync(raw.slice(8)) : raw.slice(8);
  const bits = Array.from(body.slice(0, 12), (byte) => byte.toString(2).padStart(8, '0')).join('');
  const width = parseInt(bits.slice(0, 5), 2);
  const bounds = [0, 1, 2, 3].map((i) => parseInt(bits.slice(5 + i * width, 5 + (i + 1) * width), 2) / 20);
  assert.deepStrictEqual(
    bounds,
    [0, 960, 0, 550],
    'the shipped stage must include the bottom HUD, not only the build script'
  );
  const text = body.toString('latin1');

  const source = fs.readFileSync(path.join(CLIENT, 'bridge/AquaBridge.as'), 'utf8');
  const sourceCallbacks = Array.from(source.matchAll(/addCallback\('([^']+)'/g), (match) => match[1]);
  assert.ok(sourceCallbacks.length > 0, 'AquaBridge.as must register its callbacks');
  assert.deepStrictEqual(
    bridgeCallbacks.slice().sort(),
    sourceCallbacks.slice().sort(),
    'src/client/bridge-callbacks.js must exactly match the callbacks registered in AquaBridge.as'
  );
  sourceCallbacks.forEach(function (name) {
    assert.ok(text.indexOf(name) !== -1, 'built bridge does not register ' + name);
  });
  assert.ok(
    text.indexOf('Loader4.swf?ver=b') !== -1 && text.indexOf('game root available') !== -1,
    'the built bridge must start Loader4 and wait for its initialized Game root'
  );
  assert.ok(
    text.indexOf('approachTargetWithoutAttack') !== -1,
    'the built bridge must carry the walk-only approach used with the basic attack off'
  );
  assert.ok(text.indexOf('SHOW_ALL') !== -1, 'the built bridge must carry the window-following scale mode');
  const build = fs.readFileSync(path.join(CLIENT, 'bridge/build.sh'), 'utf8');
  assert.ok(/-default-size\s+960\s+550/.test(build), 'the bridge stage must match the game and Loader4 960x550 stage');
  const windowConfig = fs.readFileSync(path.join(REPO, 'res/windows/config.js'), 'utf8');
  assert.ok(/height:\s*550/.test(windowConfig), "the plain game window must not crop the game's bottom 20 px");
});
