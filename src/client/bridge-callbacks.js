// The bridge SWF's ExternalInterface callbacks (formerly the bundled manifest's bridgeCallbacks).
// The page-side bridge API probes for these names, and the built bridge asset registers them.
module.exports = [
    'getGameObject',
    'getGameObjectS',
    'setGameObject',
    'callGameFunction',
    'callGameFunction0',
    'isNull',
    'sendClientPacket',
    'pollEvents',
    'getBridgeFps',
    'AttackMonster',
    'AttackMonsterByMonMapId',
    'UseSkill',
    'ForceUseSkill',
    'CancelTargetSelf',
    'SetTargetPvP',
    'RejectDrop',
    'GetItemTree',
    'SetInfiniteRangeEnabled',
    'SetWalkSpeedEnabled',
    'SetSkipCutscenesEnabled',
    'GetSkipCutscenesStatus'
];
