import { lazy } from "react";

// Keep volatile combat preload URLs out of the main entry chunk.
export const loadBuildsPage = () => import("../pages/builds/BuildsPage");
export const loadTeamPage = () => import("../pages/teams/TeamAnalysisPage");
export const ArtifactBuildsPage = lazy(loadBuildsPage);
export const TeamCompPage = lazy(loadTeamPage);
