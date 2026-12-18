const { assertLocalNonProductionSupabase } = require("./guard-env");

if (process.env.SKIP_START_GUARD !== "1") {
  assertLocalNonProductionSupabase({ checkBuiltArtifacts: true, mode: "start" });
}
