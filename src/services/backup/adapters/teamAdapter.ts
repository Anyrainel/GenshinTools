import type { CloudExportPartition } from "@/domain/backup/types";
import {
  compactTeamSetupConfigs,
  type TeamCompDelta,
} from "@/domain/team/teamDeltas";
import type { TeamSetupConfig } from "@/domain/team/types";
import { TEAM_CLOUD_VERSION } from "@/services/backup/registry";
import { migrateCharacterBuffTriggerConfigs } from "@/stores/migration/characterBuffTriggers";
import { migrateLegacyMityaBeaconConfigs } from "@/stores/migration/mityaBeacons";
import { migratePreview7253Configs } from "@/stores/migration/preview7253";
import { migrateRadianceSetupConfigs } from "@/stores/migration/radianceOptions";
import { migrateReleasedTeamWeapons } from "@/stores/migration/releasedWeaponIds";
import { migrateTeamAnalysisConfigs } from "@/stores/migration/teamAnalysis";
import {
  migrateLegacyFormulaUnitConfigs,
  migrateLegacySkirkFormulaUnitConfigs,
} from "@/stores/migration/teamFormulaUnits";
import { migrateValeriySupportConfigs } from "@/stores/migration/valeriySupport";
import { PersistedTeamStoreSchema } from "@/stores/schemas";

export type TeamCloudSnapshot = {
  buffIdentityVersion?: 1;
  activePresetId: string | null;
  compDeltas: TeamCompDelta[];
  configsByTeamId: Record<string, TeamSetupConfig>;
  author: string;
  description: string;
  updatedAt: number;
};

export type TeamCloudPayload = {
  activePresetId: string | null;
  presetRevision?: string;
  compDeltas: TeamCompDelta[];
  configsByTeamId: Record<string, TeamSetupConfig>;
  author?: string;
  description?: string;
  updatedAt?: number;
};

export type TeamRestorePatch = TeamCloudSnapshot;

export function teamToCloud(
  snapshot: TeamCloudSnapshot
): CloudExportPartition<TeamCloudPayload>[] {
  snapshot = migrateReleasedTeamWeapons({
    ...snapshot,
    configsByTeamId: migratePreview7253Configs(
      snapshot.configsByTeamId,
      snapshot.buffIdentityVersion !== 1,
      snapshot.compDeltas
    ),
  });
  const configsByTeamId = compactTeamSetupConfigs(
    migrateRadianceSetupConfigs(
      migrateCharacterBuffTriggerConfigs(snapshot.configsByTeamId)
    )
  );
  return [
    {
      namespace: "teams",
      partitionKey: "all",
      schemaVersion: TEAM_CLOUD_VERSION,
      conflictPolicy: "explicit-choice",
      isDefaultState: isDefaultTeamSnapshot(snapshot, configsByTeamId),
      payload: {
        activePresetId: snapshot.activePresetId,
        compDeltas: snapshot.compDeltas,
        configsByTeamId,
        author: snapshot.author,
        description: snapshot.description,
        updatedAt: snapshot.updatedAt,
      } satisfies TeamCloudPayload,
    },
  ];
}

export function teamFromCloud(
  partitions: CloudExportPartition[]
): TeamRestorePatch {
  const partition = partitions.find(
    (partition) => partition.namespace === "teams"
  );
  const current = partition?.payload as TeamCloudPayload | undefined;
  let configsByTeamId = migratePreview7253Configs(
    current?.configsByTeamId ?? {},
    (partition?.schemaVersion ?? TEAM_CLOUD_VERSION) < 10,
    current?.compDeltas ?? []
  );
  if (partition && partition.schemaVersion < 2) {
    configsByTeamId = migrateLegacyFormulaUnitConfigs(configsByTeamId);
  }
  if (partition && partition.schemaVersion < 3) {
    configsByTeamId = migrateLegacySkirkFormulaUnitConfigs(configsByTeamId);
  }
  if (partition && partition.schemaVersion < 5) {
    configsByTeamId = migrateTeamAnalysisConfigs(configsByTeamId);
  }
  // Canonicalize trigger labels and pre-v12 preview buff identities on import.
  configsByTeamId = migrateValeriySupportConfigs(
    migrateCharacterBuffTriggerConfigs(configsByTeamId)
  );
  if (partition && partition.schemaVersion < 8) {
    configsByTeamId = migrateLegacyMityaBeaconConfigs(configsByTeamId);
  }
  if (partition && partition.schemaVersion < 9) {
    configsByTeamId = migrateRadianceSetupConfigs(configsByTeamId);
  }
  const restored = {
    buffIdentityVersion: 1 as const,
    activePresetId: current?.activePresetId ?? null,
    compDeltas: current?.compDeltas ?? [],
    configsByTeamId,
    author: current?.author ?? "",
    description: current?.description ?? "",
    updatedAt:
      getMetadataUpdatedAt(partition) ?? current?.updatedAt ?? Date.now(),
  };
  const migrated =
    partition && partition.schemaVersion < 8
      ? migrateReleasedTeamWeapons(restored)
      : restored;
  const parsed = PersistedTeamStoreSchema.parse(migrated);
  // Cloud v6 adds optional absolute count targets. Prior v5 delta/exact maps
  // keep their meaning and no target is synthesized during restore.
  return {
    ...migrated,
    activePresetId: parsed.activePresetId,
    compDeltas: parsed.compDeltas as TeamCompDelta[],
    configsByTeamId: parsed.configsByTeamId as Record<string, TeamSetupConfig>,
    author: parsed.author,
    description: parsed.description,
  };
}

function getMetadataUpdatedAt(
  partition: CloudExportPartition | undefined
): number | undefined {
  const values = (partition?.metadata?.records ?? [])
    .filter(
      (record) => record.kind === "teams" || record.kind === "teamConfigs"
    )
    .flatMap((record) =>
      typeof record.updatedAt === "number" ? [record.updatedAt] : []
    );
  return values.length ? Math.max(...values) : undefined;
}

function isDefaultTeamSnapshot(
  snapshot: TeamCloudSnapshot,
  configsByTeamId: Record<string, TeamSetupConfig>
) {
  if (snapshot.compDeltas.length > 0) return false;
  if (Object.keys(configsByTeamId).length > 0) return false;
  if (snapshot.activePresetId != null) return true;
  return snapshot.author === "" && snapshot.description === "";
}
