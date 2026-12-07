'use strict';

// Guards the supervisors' Android app (android-admin/). It is a separate TWA from
// the public app: different package, different start URL, same upload key.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const projectRoot = __dirname;
const appRoot = path.join(projectRoot, 'app');
const repoRoot = path.join(projectRoot, '..');

const appGradle = fs.readFileSync(path.join(appRoot, 'build.gradle'), 'utf8');
const settingsGradle = fs.readFileSync(path.join(projectRoot, 'settings.gradle'), 'utf8');
const manifest = fs.readFileSync(path.join(appRoot, 'src', 'main', 'AndroidManifest.xml'), 'utf8');
const strings = fs.readFileSync(path.join(appRoot, 'src', 'main', 'res', 'values', 'strings.xml'), 'utf8');
const wrapper = fs.readFileSync(path.join(projectRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties'), 'utf8');
const assetLinks = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'app', '.well-known', 'assetlinks.json'), 'utf8')
);

function targets(packageName) {
  return assetLinks.filter(function (statement) {
    return statement.target && statement.target.package_name === packageName;
  });
}

test('the admin app is its own Gradle project with the admin package', function () {
  assert.match(settingsGradle, /rootProject\.name = "HaressAdmin"/);
  assert.match(settingsGradle, /include ':app'/);

  assert.match(appGradle, /namespace 'com\.horass96\.haressadmin'/);
  assert.match(appGradle, /applicationId 'com\.horass96\.haressadmin'/);
  assert.doesNotMatch(appGradle, /com\.horass96\.haress'/, 'must not reuse the public app package');
  assert.match(appGradle, /compileSdk 36/);
  assert.match(appGradle, /targetSdk 36/);
  assert.match(appGradle, /minSdk 21/);
});

test('the admin app opens the supervisors panel', function () {
  assert.match(
    manifest,
    /android:name="android\.support\.customtabs\.trusted\.DEFAULT_URL"\s+android:value="https:\/\/horrass96\.com\/admin"/
  );
  assert.match(appGradle, /androidbrowserhelper:androidbrowserhelper:2\.5\.0/);
  assert.match(strings, /<string name="app_name">\u062d\u0627\u0631\u0633 \u2014 \u0627\u0644\u0645\u0634\u0631\u0641\u064a\u0646<\/string>/);
});

test('link handling stays inside /admin so the public app keeps the rest of the site', function () {
  assert.match(manifest, /android:autoVerify="true"/);
  const prefixes = manifest.match(/android:pathPrefix="\/admin"/g) || [];
  assert.equal(prefixes.length, 2, 'one path filter per host');
  assert.match(manifest, /android:host="horrass96\.com"/);
  assert.match(manifest, /android:host="www\.horrass96\.com"/);
  assert.match(manifest, /android\.permission\.INTERNET/);
});

test('Digital Asset Links lists the admin package for the same site', function () {
  const admin = targets('com.horass96.haressadmin');
  assert.equal(admin.length, 1, 'one statement for the admin package');
  assert.deepEqual(admin[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.equal(admin[0].target.namespace, 'android_app');
  for (const fingerprint of admin[0].target.sha256_cert_fingerprints) {
    assert.match(fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }

  assert.equal(targets('com.horass96.haress').length, 1, 'the public app keeps its statement');
  assert.match(
    strings,
    /https:\/\/horrass96\.com\/\.well-known\/assetlinks\.json/
  );
});

test('signing comes from keystore.properties or KEYSTORE_* and no key material is committed', function () {
  for (const name of [
    'keystore.properties',
    'KEYSTORE_PATH',
    'KEYSTORE_PASSWORD',
    'KEYSTORE_ALIAS',
    'KEYSTORE_KEY_PASSWORD',
    'requireReleaseSigning',
  ]) {
    assert.ok(appGradle.includes(name), name);
  }

  const banned = /\.(jks|keystore|p12)$|^keystore\.properties$/;
  const offenders = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'build' || entry.name === '.gradle') continue;
        walk(full);
      } else if (banned.test(entry.name)) {
        offenders.push(path.relative(projectRoot, full));
      }
    }
  })(projectRoot);
  assert.deepEqual(offenders, []);
});

test('MainActivity lives in the admin package and launches the trusted activity', function () {
  const javaPath = path.join(
    appRoot, 'src', 'main', 'java', 'com', 'horass96', 'haressadmin', 'MainActivity.java'
  );
  const java = fs.readFileSync(javaPath, 'utf8');
  assert.match(java, /^package com\.horass96\.haressadmin;/m);
  assert.match(java, /extends LauncherActivity/);
  assert.match(manifest, /android:name="\.MainActivity"/);
});

test('the Gradle wrapper is pinned and the launcher resources are present', function () {
  assert.match(wrapper, /gradle-8\.11\.1-bin\.zip/);
  assert.ok(fs.existsSync(path.join(projectRoot, 'gradle', 'wrapper', 'gradle-wrapper.jar')));
  for (const resource of [
    ['res', 'values', 'colors.xml'],
    ['res', 'values', 'styles.xml'],
    ['res', 'drawable-nodpi', 'splash.png'],
    ['res', 'mipmap-anydpi-v26', 'ic_launcher.xml'],
    ['res', 'mipmap-xxxhdpi', 'ic_launcher.png'],
  ]) {
    assert.ok(fs.existsSync(path.join(appRoot, 'src', 'main', ...resource)), resource.join('/'));
  }
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/);
});
