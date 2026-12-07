// Digital Asset Links for the Android app (Trusted Web Activity), served at
// https://play.horrass96.com/.well-known/assetlinks.json so the installed app opens
// full screen without a URL bar. Kept as a worker route as well as a static file, so
// the answer never depends on how dot-directories are handled by the assets layer.
//
// sha256_cert_fingerprints: the upload keystore certificate (CN=Mohamed Serag,
// OU=Haress), read from the certificate inside the published haress-1.0.0-release.apk.
// Confirmed by Mohamed as the upload key; the 10:B3:... value that arrived on this
// branch from another agent was not it and has been removed.
//
// After the first Play upload, add Google's app-signing key SHA-256 here as a second
// entry (Play Console -> Test and release -> Setup -> App integrity -> App signing key
// certificate). Play re-signs the app, so installs from the store check that one.
export const ASSETLINKS = JSON.stringify([
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.horass96.haress',
      sha256_cert_fingerprints: [
        'EC:75:E4:FE:6E:3F:92:A7:CC:E9:01:92:05:07:85:9A:52:9F:70:16:90:08:22:46:74:37:A5:3B:73:18:86:15'
      ]
    }
  }
], null, 2) + '\n';
