import {
  installPersistentMirrorCaptureInMain,
} from '../src/platform/mirror-persistent-capture';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installPersistentMirrorCaptureInMain();
  },
});
