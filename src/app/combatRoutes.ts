import { lazy } from "react";

// Keep volatile combat preload URLs out of the main entry chunk.
export const ArtifactBuildsPage = lazy(
  () => import("../pages/builds/BuildsPage")
);
export const TeamCompPage = lazy(
  () => import("../pages/teams/TeamAnalysisPage")
);
