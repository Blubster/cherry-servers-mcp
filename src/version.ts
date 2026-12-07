import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface PackageManifest {
  name: string;
  version: string;
}

const pkg = require("../package.json") as PackageManifest;

export const SERVER_NAME = pkg.name;
export const SERVER_VERSION = pkg.version;
