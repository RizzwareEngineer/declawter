import { defineControlUiPlugin } from "openclaw/plugin-sdk/control-ui";
import { app } from "../../app.ts";

export default defineControlUiPlugin({
  id: app.id,
  activate: (host) => {
    host.ui.registerPage({
      id: "list",
      label: app.name,
      mount: (container) => container.replaceChildren(app.name),
    });
    host.ui.registerNavigation({ id: "list", label: app.name, page: { id: "list" }, defaultVisible: true });
  },
});
