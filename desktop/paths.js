const fs = require("fs");
const path = require("path");

function getExtensionRoot(isPackaged) {
  if (isPackaged) return path.join(process.resourcesPath, "extension");
  return path.resolve(__dirname, "..");
}

function getWindowIcon(isPackaged) {
  const packaged = path.join(process.resourcesPath, "icon.png");
  if (isPackaged && fs.existsSync(packaged)) return packaged;
  const generated = path.join(__dirname, "build", "icon.png");
  if (fs.existsSync(generated)) return generated;
  return path.join(getExtensionRoot(false), "icons", "icon128.png");
}

module.exports = { getExtensionRoot, getWindowIcon };
