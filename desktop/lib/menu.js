const { Menu } = require("electron");

function buildMenu(actions) {
  const file = [
    { id: "home", label: "Home", click: () => actions.home() }
  ];
  if (process.platform !== "darwin") {
    file.push({ type: "separator" }, { role: "quit" });
  }

  const backAccel = process.platform === "darwin" ? "Cmd+[" : "Alt+Left";
  const forwardAccel = process.platform === "darwin" ? "Cmd+]" : "Alt+Right";

  const template = [];
  if (process.platform === "darwin") {
    template.push({
      label: "X Video Tube",
      submenu: [
        { role: "about" },
        {
          id: "check-for-updates",
          label: "Check for Updates...",
          click: () => actions.checkForUpdates && actions.checkForUpdates()
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" }
      ]
    });
  }

  template.push(
    { label: "File", submenu: file },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        {
          id: "toggle-video-mode",
          label: "Toggle Video Mode",
          accelerator: "Alt+V",
          click: () => actions.toggleVideoMode()
        },
        { type: "separator" },
        { id: "back", label: "Back", accelerator: backAccel, click: () => actions.back() },
        { id: "forward", label: "Forward", accelerator: forwardAccel, click: () => actions.forward() },
        { id: "reload", label: "Reload", accelerator: "CmdOrCtrl+R", click: () => actions.reload() },
        { type: "separator" },
        { id: "fullscreen", label: "Fullscreen", accelerator: "F11", click: () => actions.fullscreen() }
      ]
    },
    {
      label: "Help",
      submenu: [
        { id: "help", label: "X Video Tube Help", click: () => actions.help() },
        { id: "tip-jar", label: "Tip Jar", click: () => actions.tip() },
        { id: "github", label: "GitHub", click: () => actions.github() },
        ...(process.platform === "darwin" ? [] : [
          { type: "separator" },
          {
            id: "check-for-updates",
            label: "Check for Updates...",
            click: () => actions.checkForUpdates && actions.checkForUpdates()
          },
          { role: "about" }
        ])
      ]
    }
  );

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  return menu;
}

module.exports = { buildMenu };
