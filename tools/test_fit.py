#!/usr/bin/env python3
"""test_fit.py - the build's signal check on a pretend head unit: a signal its installer would refuse is left out, the
app's other signals and the other apps stay as they are.   NODE=<node> python tools/test_fit.py"""
import copy, json, os, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'kit', 'tools'))
import build  # noqa: E402

SOUND, ASD = 'de.bmw.powertrain.enginesound.EngineSoundConfiguration', 'de.bmw.infotainment.vehicle.VSGSwitch'
# a stand-in for the firmware's bundle: a generator that refuses what the test tells it to
BUNDLE = '''(function(m,c,e){function r(n){var x={exports:{}};m[n][0](r,x,x.exports);return x.exports}return r})({
1:[function(require,module,exports){},{"someip-interfaces-generator/IFConfigGenerator":2,"someip-interfaces-generator/AclGenerator":3}],
2:[function(require,module,exports){exports.generate=function(db,m){(db.refuse||[]).forEach(function(i){if(m.proxies[i])throw new Error("generator says no to "+i.split(".").pop())});return {}}},{}],
3:[function(require,module,exports){exports.generate=function(){return {offers:[],requests:[]}}},{}]},{},[1]);'''


def spec_of(app):
    return json.load(open(os.path.join(ROOT, 'apps', app, 'app.json'), encoding='utf-8'))


def catalog_for(specs):
    """A catalog that has everything the apps ask for."""
    ifs, ids = {}, {}
    for s in specs:
        for i, f in s['signals'].items():
            e = ifs.setdefault(i, {'fields': {}, 'methods': {}, 'events': {}})
            for k, v in f.items():
                if k[0] != '_':
                    e['fields'].setdefault(k, {}).update({n: {} for c, n in (('r', 'getter'), ('s', 'notifier'), ('w', 'setter')) if c in v})
            e['methods'].update({m: {} for m in f.get('_methods', [])})
            e['events'].update({m: {} for m in f.get('_broadcasts', [])})
            n = f.get('_instances', '1')
            ids.setdefault(i, {}).update({'1' if n == '*' else n: 1})
    return {'interfaces': ifs, 'instanceIDs': ids}


def run(spec, cat, d):
    p = os.path.join(d, 'cat.json')
    json.dump(cat, open(p, 'w'))
    m = build.manifest_for(copy.deepcopy(spec))
    miss = build.fit_to_unit(m, spec, p)
    return m['proxies'], miss, build.ask_generator(m, spec, p)


with tempfile.TemporaryDirectory() as d:
    os.environ['OAP_APPMGMT'] = os.path.join(d, 'AppManagement.js')
    open(os.environ['OAP_APPMGMT'], 'w').write(BUNDLE)
    apps = sorted(a for a in os.listdir(os.path.join(ROOT, 'apps')) if os.path.exists(os.path.join(ROOT, 'apps', a, 'app.json')))
    full = catalog_for([spec_of(a) for a in apps])
    for a in apps:      # a car that has everything: nothing changes
        s = spec_of(a)
        want = build.manifest_for(copy.deepcopy(s))['proxies']
        for i in want:
            if i in s['signals'] and want[i]['instances'] == '*':
                want[i]['instances'] = ['1']
        p, miss, ref = run(s, full, d)
        assert p == want and not miss and not ref, (a, miss, ref)
    dme = spec_of('apex_dme_controls')
    n = len(run(dme, full, d)[0])

    c = copy.deepcopy(full); c['instanceIDs'][SOUND] = {'Front': 3, 'Rear': 0}      # another instance name
    assert run(dme, c, d)[0][SOUND]['instances'] == ['Front']
    c = copy.deepcopy(full); del c['instanceIDs'][ASD]                              # no instance at all
    p, miss, ref = run(dme, c, d)
    assert ASD not in p and SOUND in p and len(p) == n - 1 and list(miss) == [ASD + ': no instance']
    c = copy.deepcopy(full); del c['interfaces'][SOUND]                             # not on this car
    p, miss, ref = run(dme, c, d)
    assert SOUND not in p and len(p) == n - 1
    c = copy.deepcopy(full); c['refuse'] = [ASD, SOUND]                             # refused for a reason of BMW's own
    p, miss, ref = run(dme, c, d)
    assert len(p) == n - 2 and ref == {ASD: 'generator says no to VSGSwitch', SOUND: 'generator says no to EngineSoundConfiguration'}, ref
    c['refuse'] = ['de.bmw.infotainment.vehicle.CDS']                               # a needed one: left for the installer to say
    p, miss, ref = run(dme, c, d)
    assert len(p) == n and not ref
    open(os.environ['OAP_APPMGMT'], 'w').write('something else')                    # an unknown firmware: nothing is taken out
    c['refuse'] = [ASD]
    p, miss, ref = run(dme, c, d)
    assert len(p) == n and not ref
print('Signal check: all checks passed (%s)' % ', '.join(apps))
