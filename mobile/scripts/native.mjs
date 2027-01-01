import { execFileSync } from "node:child_process";
import { nativeVersion } from "./native-versions.mjs";
import { pinnedKey } from "./signing.mjs";
import { mode, site, scheme, label } from "./target.mjs";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { kokoroFiles, kokoroPath } from "../../lib/kokoro/assets.ts";

const platform = process.argv[2];
if (!["android", "ios"].includes(platform)) throw new Error("Choose android or ios.");
const { version, code } = nativeVersion();
if (platform === "ios") {
  if (mode !== "production") throw new Error("iOS requires the production target.");
  writeFileSync("ios/version.xcconfig", `MARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${code}\n`);
}
execFileSync("./node_modules/.bin/cap", [existsSync(platform) ? "sync" : "add", platform], { stdio: "inherit" });

// Rasterize the existing brand mark at the native template's target sizes.
async function icon(file, width, height, size) {
  const logo = await sharp("../public/favicon.svg", { density: 1200 }).resize(size).png().toBuffer();
  await sharp({ create: { width, height, channels: 3, background: "white" } })
    .composite([{ input: logo }]).removeAlpha().png().toFile(file);
}

if (platform === "android") {
  const res = "android/app/src/main/res/";
  for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const dir = res + "mipmap-" + density + "/";
    for (const name of ["ic_launcher", "ic_launcher_round"]) {
      await icon(dir + name + ".png", 48 * scale, 48 * scale, 36 * scale);
    }
    await icon(dir + "ic_launcher_foreground.png", 108 * scale, 108 * scale, 62 * scale);
  }
  for (const dir of readdirSync(res).filter((name) => name.startsWith("drawable"))) {
    const path = res + dir + "/splash.png";
    if (!existsSync(path)) continue;
    const { width, height } = await sharp(path).metadata();
    await icon(path, width, height, Math.round(Math.min(width, height) * 0.24));
  }
  const local = mode === "device-test";
  const main = "android/app/src/main/";
  writeFileSync(main + "assets/kokoro.json", JSON.stringify({ files: kokoroFiles, path: kokoroPath }));
  const configPath = main + "assets/capacitor.config.json";
  const config = JSON.parse(readFileSync(configPath));
  config.plugins.LiveUpdate.publicKey = pinnedKey();
  writeFileSync(configPath, JSON.stringify(config));
  for (const name of readdirSync("native/android").filter(name => name.endsWith(".java"))) {
    copyFileSync("native/android/" + name, main + "java/online/unmumble/app/" + name);
  }
  for (const [source, target] of [["tests/android/", "test"], ["tests/android/device/", "androidTest"]]) {
    const dir = "android/app/src/" + target + "/java/online/unmumble/app/";
    mkdirSync(dir, { recursive: true });
    for (const file of readdirSync(source).filter(name => name.endsWith("Test.java"))) {
      copyFileSync(source + file, dir + file);
    }
  }
  copyFileSync("native/android/pronunciation.js", main + "assets/public/pronunciation.js");
  // Use the same exact paths for Android's resolver and explicit intents sent directly to the activity.
  const paths = JSON.parse(readFileSync("native/android/app-links.json", "utf8"));
  const links = paths.flatMap(path => path === "/" ? ["", "/"] : [path, path + "/"]);
  const host = local ? "unmumble.test" : new URL(site).hostname;
  writeFileSync(main + "AndroidManifest.xml", readFileSync("native/android/AndroidManifest.xml", "utf8")
    .replace("<!-- APP_LINK_PATHS -->", links.map(path => `<data android:path="${path}"/>`).join("\n                "))
    .replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="' + local + '"'));
  copyFileSync("native/android/reminder-icon.xml", res + "drawable/ic_reminder.xml");
  copyFileSync("native/android/selection.xml", res + "values/selection.xml");
  mkdirSync(res + "values-night", { recursive: true });
  copyFileSync("native/android/selection-night.xml", res + "values-night/selection.xml");
  writeFileSync(res + "values/origin.xml", `<resources>
    <string name="api_origin">${site}</string>
    <string name="app_link_host">${host}</string>
    <string-array name="app_link_paths">${paths.map(path => `<item>${path}</item>`).join("")}</string-array>
  </resources>`);
  const strings = res + "values/strings.xml";
  writeFileSync(strings, readFileSync(strings, "utf8")
    .replace(/(<string name="(?:app_name|title_activity_main)">)[^<]*/g, "$1" + label));
  const gradle = "android/app/build.gradle";
  const build = readFileSync(gradle, "utf8")
    .replace(/dependencies \{(?![\s\S]*com\.microsoft\.onnxruntime:)/, 'dependencies {\n    implementation "com.microsoft.onnxruntime:onnxruntime-android:1.31.1"');
  writeFileSync(gradle, (build.includes("com.squareup.okhttp3:okhttp:") ? build :
    build.replace("dependencies {", 'dependencies {\n    implementation "com.squareup.okhttp3:okhttp:5.3.2"'))
    .replace(/applicationId "[^"]*"/, 'applicationId "' + scheme + '"')
    .replace(/versionCode \d+/, "versionCode " + code)
    .replace(/versionName "[^"]*"/, 'versionName "' + version + '"'));
} else {
  // Xcode reads the app workspace's lockfile when the Swift package is local.
  const swiftpm = "ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/";
  mkdirSync(swiftpm, { recursive: true });
  copyFileSync("ios/App/CapApp-SPM/Package.resolved", swiftpm + "Package.resolved");
  copyFileSync("www/selection.html", "ios/App/App/selection.html");
  const assets = "ios/App/App/Assets.xcassets/";
  await icon(assets + "AppIcon.appiconset/AppIcon-512@2x.png", 1024, 1024, 820);
  for (const image of readdirSync(assets + "Splash.imageset").filter((name) => name.endsWith(".png"))) {
    await icon(assets + "Splash.imageset/" + image, 2732, 2732, 400);
  }
}
