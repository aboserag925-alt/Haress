// Digital Asset Links for the Android app (Trusted Web Activity), served at
// https://play.horrass96.com/.well-known/assetlinks.json so the installed app opens
// full screen without a URL bar. Kept as a worker route as well as a static file, so
// the answer never depends on how dot-directories are handled by the assets layer.
//
// sha256_cert_fingerprints lists every certificate the app may be signed with:
//   1. EC:75:...:86:15 - upload keystore certificate, read from the certificate inside
//      the published haress-1.0.0-release.apk (CN=Mohamed Serag, OU=Haress).
//   2. 10:B3:...:F8:77 - the value recorded by the other agent on this branch; kept so a
//      build signed with it also verifies, pending confirmation of which is the upload key.
// After the first Play upload, add Google's app-signing key SHA-256 here as a third entry
// (Play Console -> Test and release -> Setup -> App integrity -> App signing key certificate).
export const ASSETLINKS = JSON.stringify([
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.horass96.haress',
      sha256_cert_fingerprints: [
        'EC:75:E4:FE:6E:3F:92:A7:CC:E9:01:92:05:07:85:9A:52:9F:70:16:90:08:22:46:74:37:A5:3B:73:18:86:15',
        '10:B3:56:81:B8:5C:B4:A9:CE:24:90:C4:21:07:9D:14:67:18:C6:D2:22:7C:63:BC:2A:39:C2:B0:26:21:F8:77'
      ]
    }
  }
], null, 2) + '\n';
