import { createHashHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { AppLayout } from "./components/AppLayout";
import { HomePage } from "./routes/HomePage";
import { PagePage } from "./routes/PagePage";
import { ArchivePage, TrashPage } from "./routes/BinPages";
import { MyTasksPage } from "./routes/MyTasksPage";
import { MeetingsPage } from "./routes/MeetingsPage";
import { NotFound, RootError, RouteError } from "./components/ErrorScreen";

const rootRoute = createRootRoute({ component: AppLayout, errorComponent: RootError });

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage });

const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/p/$pageId", component: PagePage });

const tasksRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tasks", component: MyTasksPage });

const meetingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/meetings", component: MeetingsPage });

const archiveRoute = createRoute({ getParentRoute: () => rootRoute, path: "/archive", component: ArchivePage });

const trashRoute = createRoute({ getParentRoute: () => rootRoute, path: "/trash", component: TrashPage });

export const router = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, pageRoute, tasksRoute, meetingsRoute, archiveRoute, trashRoute]),
  // Hash history works the same in the browser and under Tauri's custom protocol.
  history: createHashHistory(),
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: NotFound,
  defaultOnCatch: (error, info) => console.error("Caught a route error", error, info.componentStack),
  // Opening another page fades the page area in (app.css); the first load does not animate.
  defaultViewTransition: {
    types: ({ fromLocation, pathChanged }) => (fromLocation && pathChanged ? ["page"] : false),
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
