// Digital Asset Links for the Android app (Trusted Web Activity), served at
// https://play.horrass96.com/.well-known/assetlinks.json so the installed app opens
// full screen without a URL bar. Kept as a worker route as well as a static file, so
// the answer never depends on how dot-directories are handled by the assets layer.
//
// sha256_cert_fingerprints, in order:
//   1. EC:75:... - the upload keystore certificate (CN=Mohamed Serag, OU=Haress), read
//      from the certificate inside the published haress-1.0.0-release.apk. Confirmed by
//      Mohamed as the upload key; the 10:B3:... value that arrived on this branch from
//      another agent was not it and has been removed.
//   2. 37:EB:... - Google's Play App Signing key, taken from the Digital Asset Links
//      snippet on Play Console -> App integrity -> App signing (Dec 8, 2026). Play
//      re-signs the app, so installs from the store check this one.
export const ASSETLINKS = JSON.stringify([
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.horass96.haress',
      sha256_cert_fingerprints: [
        'EC:75:E4:FE:6E:3F:92:A7:CC:E9:01:92:05:07:85:9A:52:9F:70:16:90:08:22:46:74:37:A5:3B:73:18:86:15',
        '37:EB:7F:CD:3E:8D:FE:7D:AA:3B:C6:2C:8B:0E:21:9A:CF:65:14:D1:87:BF:A6:0E:F8:CA:2E:DD:D2:C1:39:85'
      ]
    }
  }
], null, 2) + '\n';
