// Digital Asset Links for the Android app (Trusted Web Activity), served at
// https://play.horrass96.com/.well-known/assetlinks.json so the installed app opens
// full screen without a URL bar. Kept as a worker route as well as a static file, so
// the answer never depends on how dot-directories are handled by the assets layer.
//
// sha256_cert_fingerprints, in order:
//   1. 1F:0F:... - the classical key of Google's Play App Signing key, from Play Console
//      -> App integrity -> App signing -> Classical key (Dec 8, 2026).
//   2. 9E:52:... - the post-quantum half of that same Play signing key.
//   3. 37:EB:... - the "Previous app signing keys" entry on that page; Play's own Digital
//      Asset Links snippet still lists this one, so it stays.
//   4. EC:75:... - the upload keystore certificate (CN=Mohamed Serag, OU=Haress), read
//      from the certificate inside the published haress-1.0.0-release.apk. Confirmed by
//      Mohamed as the upload key; the 10:B3:... value that arrived on this branch from
//      another agent was not it and has been removed.
// Play re-signs the app, so installs from the store check the Play keys, never the upload
// key; the upload key stays listed for a build signed locally.
export const ASSETLINKS = JSON.stringify([
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.horass96.haress',
      sha256_cert_fingerprints: [
        '1F:0F:BF:D1:DF:E7:31:C4:69:3C:9E:18:90:02:3E:6B:D3:38:52:47:3D:E8:89:C2:1E:9E:B2:E8:3B:41:E3:30',
        '9E:52:24:57:29:C8:AC:4E:33:10:A7:AD:39:C3:60:BD:D4:DC:CF:3D:0D:7D:7C:F1:DA:11:3A:1A:4A:E4:65:F5',
        '37:EB:7F:CD:3E:8D:FE:7D:AA:3B:C6:2C:8B:0E:21:9A:CF:65:14:D1:87:BF:A6:0E:F8:CA:2E:DD:D2:C1:39:85',
        'EC:75:E4:FE:6E:3F:92:A7:CC:E9:01:92:05:07:85:9A:52:9F:70:16:90:08:22:46:74:37:A5:3B:73:18:86:15'
      ]
    }
  }
], null, 2) + '\n';
