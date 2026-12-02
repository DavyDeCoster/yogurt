"""Run the production LockController/LockPhase with platform doubles, without an app or simulator."""
from pathlib import Path
import json
import plistlib
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ios = Path(__file__).resolve().parents[1]
source = (ios/'Yogurt/YogurtApp.swift').read_text()
start = source.index('@MainActor @Observable\nfinal class LockController')
end = source.index('/// What the lock window shows:', start)
controller = source[start:end]
reveal = (ios/'Yogurt/Views/UnlockReveal.swift').read_text()
motion = reveal[reveal.index('enum UnlockMotion {'):]
view = source[source.index('struct LockView: View'):]
assert 'if phase.showsControls {' in view and 'var phase: LockPhase = .waiting' in view
assert 'LockStyle' not in source and 'previewLockStyle' not in source
assert 'LaunchCover()' in reveal and '.opacity(UnlockMotion.opacity(elapsed: elapsed))' in reveal
assert all(term not in reveal for term in ('UnlockEdge', 'UnlockRevealSurface', 'reduceMotion', '.offset(', '.mask('))
assert '#if' not in reveal and 'UserDefaults' not in reveal, 'Every build and motion setting uses the same fade'
assert '.accessibilityHidden(lock.showing || lock.revealing)' in source
info = plistlib.loads((ios/'Yogurt/Info.plist').read_bytes())
assert info['UILaunchStoryboardName'] == 'LaunchGradient' and 'UILaunchScreen' not in info
assert 'UILaunchStoryboardName: LaunchGradient' in (ios/'project.yml').read_text()
story = ET.parse(ios/'Yogurt/LaunchGradient.storyboard').getroot()
assert story.get('launchScreen') == 'YES'
mark = story.find('.//imageView[@id="launch-symbol"]')
assert mark.get('image') == 'LaunchMark'
width = float(re.search(r'static let width: CGFloat = ([\d.]+)',source).group(1))
assert float(mark.find('.//constraint[@id="symbol-width"]').get('constant')) == width == 48
assert abs(float(mark.find('.//constraint[@id="symbol-height"]').get('constant'))-width*325.014519338/363)<1e-6
for ident in ('symbol-center-x','symbol-center-y',*(f'background-{edge}' for edge in ('top','bottom','leading','trailing'))):
    assert story.find(f'.//constraint[@id="{ident}"]').get('secondItem') == 'launch-view'
for name in ('LaunchMark','LaunchGradient'):
    folder = ios/f'Yogurt/Assets.xcassets/{name}.imageset'
    asset = json.loads((folder/'Contents.json').read_text())
    assert asset['properties']['preserves-vector-representation']
    assert all((folder/image['filename']).is_file() for image in asset['images'])
print('PASS: product launch configuration, retained vector resources, 48pt mark and full-root geometry',flush=True)
fixture = (Path(__file__).parent/'LockControllerChecks.swift').read_text()
assert fixture.count('// PRODUCTION CONTROLLER') == 1
with tempfile.TemporaryDirectory(prefix='yogurt-lock-check-') as temporary:
    root = Path(temporary)
    swift = root/'Check.swift'
    swift.write_text(fixture.replace('// PRODUCTION CONTROLLER',controller+motion))
    executable = root/'check'
    # The macro host cannot create a nested sandbox in some managed development environments.
    flags = ['-Xfrontend','-disable-sandbox'] if '--disable-macro-sandbox' in sys.argv[1:] else []
    subprocess.run(['xcrun','swiftc','-parse-as-library','-swift-version','6',*flags,
                    '-module-cache-path',str(root/'module-cache'),str(swift),'-o',str(executable)],check=True)
    subprocess.run([str(executable)],check=True)
