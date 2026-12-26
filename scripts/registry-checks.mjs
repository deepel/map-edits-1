export async function checkRegistry({ check, assert, bundle, srcDir, temp, join }) {
  const registry = await bundle(join(srcDir, 'commands', 'registry.ts'), join(temp, 'registry.mjs'));
  check('Every registered command has a handler, placement and reachable entry', () => {
    const calls = [];
    const context = new Proxy({}, { get: (_, key) => (...args) => calls.push([key, ...args]) });
    const ids = new Set();
    for (const command of registry.commands) {
      assert(!ids.has(command.id), 'unique command ID'); ids.add(command.id);
      assert(typeof command.run === 'function' && command.entries.length && command.placement.length === 2, command.id);
      const before = calls.length;
      command.run(context);
      assert(calls.length === before + 1, command.id + ' handler invokes context');
      if (command.entries.includes('line') && !command.todo)
        assert(registry.resolveCommand(command.name)?.id === command.id, command.name + ' resolves');
    }
    assert(registry.resolveCommand('POLYGON')?.id === 'draw.polygon', 'typed POLYGON resolves');
  });
  check('Autocomplete and aliases preserve legacy ordering and matching', () => {
    const expected = ['LINE','POLYLINE','POLYGON','POINT','RECT','CIRCLE','SELECT','QSELECT','HIDE','ISOLATE','UNHIDE','END ISOLATION','PAN','ZOOM EXTENTS','UNDO','REDO','DELETE','EXPORT','SAVE'];
    assert(JSON.stringify(registry.commandSuggestions('')) === JSON.stringify(expected), 'empty order');
    assert(registry.commandSuggestions('li').join(',') === 'LINE,POLYLINE', 'filtered order');
    assert(registry.resolveCommand('M')?.id === 'pan' && registry.resolveCommand('QS')?.id === 'select.quick', 'aliases');
    assert(registry.resolveCommand('END ISOLATION')?.id === 'select.endIsolation', 'multiword');
  });
  check('Physical shortcut codes and command aliases resolve independently of keyboard layout', () => {
    const event = { code: 'KeyZ', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, key: 'ظ' };
    assert(registry.shortcutCommand(event)?.id === 'history.undo', 'physical Ctrl+Z');
    assert(registry.shortcutCommand({ ...event, code: 'F7', ctrlKey: false })?.id === 'view.grid', 'F7 grid');
    assert(registry.resolveCommand('PL')?.id === 'draw.polyline' && registry.resolveCommand('POL')?.id === 'draw.polygon', 'CAD aliases');
    assert(!registry.resolveCommand('DELETE unexpected'), 'unknown suffix must not execute a command');
  });
  const coordinates = await bundle(join(srcDir, 'commands', 'coordinates.ts'), join(temp, 'coordinates.mjs'));
  check('Drawing coordinates support absolute, relative and polar input', () => {
    assert(coordinates.parseCoordinate('10,20').join(',') === '10,20', 'absolute');
    assert(coordinates.parseCoordinate('@2,-3', [10, 20]).join(',') === '12,17', 'relative');
    assert(Math.abs(coordinates.parseCoordinate('@5<90', [0, 0])[1] - 5) < 1e-8, 'polar');
    assert(coordinates.parseCoordinate('@2,3') === null && coordinates.parseCoordinate('bad') === null, 'invalid');
  });
}
