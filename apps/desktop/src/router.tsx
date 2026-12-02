import { createHashHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { AppLayout } from "./components/AppLayout";
import { InboxPanel } from "./components/InboxPanel";
import { HomePage } from "./routes/HomePage";
import { PagePage } from "./routes/PagePage";

const rootRoute = createRootRoute({ component: AppLayout });

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage });

const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/p/$pageId", component: PagePage });

const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: "/inbox", component: InboxPanel });

export const router = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, pageRoute, inboxRoute]),
  // Hash history works the same in the browser and under Tauri's custom protocol.
  history: createHashHistory(),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
