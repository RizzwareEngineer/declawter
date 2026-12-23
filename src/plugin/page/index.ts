import { defineControlUiPlugin } from "openclaw/plugin-sdk/control-ui";
import { app } from "../../app.ts";
import { mountPage } from "./page.ts";

export default defineControlUiPlugin({
  id: app.id,
  activate: (host) => {
    host.ui.registerPage({ id: "list", label: app.name, mount: mountPage });
    host.ui.registerNavigation({ id: "list", label: app.name, page: { id: "list" }, defaultVisible: true });
  },
});
