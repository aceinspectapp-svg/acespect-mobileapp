// WatermelonDB's Android module reads `BuildConfig.DEBUG`, but Android Gradle Plugin 9 (Expo SDK 58 / React Native 0.88) no longer
// generates BuildConfig for library modules unless asked, and the old project-wide switch (android.defaults.buildfeatures.buildconfig)
// is gone. Without this the release build fails: "WMDatabaseDriver.java: cannot find symbol BuildConfig".
// This turns BuildConfig on for that one module, from the generated root android/build.gradle. Remove it once WatermelonDB enables
// buildConfig in its own build.gradle.
const { withProjectBuildGradle } = require('@expo/config-plugins');

const MARKER = '// withWatermelonBuildConfig';
const BLOCK = `
${MARKER}: WatermelonDB uses BuildConfig.DEBUG; AGP 9 no longer generates it for libraries by default.
subprojects { subproject ->
  if (subproject.name == 'nozbe_watermelondb') {
    subproject.plugins.withId('com.android.library') {
      subproject.android.buildFeatures.buildConfig = true
    }
  }
}
`;

module.exports = function withWatermelonBuildConfig(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withWatermelonBuildConfig: expected a Groovy android/build.gradle');
    }
    if (!cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents = `${cfg.modResults.contents.trimEnd()}\n${BLOCK}`;
    }
    return cfg;
  });
};
