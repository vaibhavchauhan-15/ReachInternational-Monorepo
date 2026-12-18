import fs from "node:fs";
import path from "node:path";

const cwd = process.cwd();
const fontScalePluginPath =
  [
    path.resolve(cwd, "postcss-font-scale.cjs"),
    path.resolve(cwd, "apps/web/postcss-font-scale.cjs"),
  ].find((candidate) => fs.existsSync(candidate)) || "./postcss-font-scale.cjs";

const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    [fontScalePluginPath]: {},
  },
};

export default config;
