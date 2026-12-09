import { describe, expect, it } from "vitest";
import type { AuditLogEntry } from "@logistics/api-client";
import {
  actionLabelKey,
  actorLabel,
  entityLabelKey,
  fallbackEntityId,
  isUuid,
  shortId,
  uniqueEntityIds,
} from "./labels.ts";

const uuid = "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d";

function entry(entity: string, entityId: string | null): AuditLogEntry {
  return {
    id: `${entity}-${entityId}`,
    actorUserId: null,
    action: "test",
    entity,
    entityId,
    data: null,
    createdAt: "2026-12-09T00:00:00.000Z",
  };
}

describe("actionLabelKey", () => {
  it("flattens dotted action codes", () => {
    expect(actionLabelKey("statement.generate")).toBe("statement_generate");
    expect(actionLabelKey("stock.receive")).toBe("stock_receive");
    expect(actionLabelKey("plain")).toBe("plain");
  });
});

describe("entityLabelKey", () => {
  it("flattens dotted entity codes", () => {
    expect(entityLabelKey("rate_card")).toBe("rate_card");
    expect(entityLabelKey("some.entity")).toBe("some_entity");
  });
});

describe("isUuid and shortId", () => {
  it("recognizes UUIDs and truncates them", () => {
    expect(isUuid(uuid)).toBe(true);
    expect(isUuid("WB-2026-000001")).toBe(false);
    expect(shortId(uuid)).toBe("8a7b6c5d");
    expect(shortId(uuid, 4)).toBe("8a7b");
  });
});

describe("fallbackEntityId", () => {
  it("shortens UUIDs but keeps business ids", () => {
    expect(fallbackEntityId(uuid)).toBe("8a7b6c5d");
    expect(fallbackEntityId("WB-2026-000001")).toBe("WB-2026-000001");
  });
});

describe("uniqueEntityIds", () => {
  it("collects distinct ids for one entity in first-seen order", () => {
    expect(
      uniqueEntityIds(
        [
          entry("statement", uuid),
          entry("statement", null),
          entry("invoice", "bbbbbbbb-0000-4000-8000-000000000002"),
          entry("statement", uuid),
        ],
        "statement",
      ),
    ).toEqual([uuid]);
  });
});

describe("actorLabel", () => {
  it("labels system actors and resolves usernames with a short id fallback", () => {
    const names = new Map([["user-1", "alice"]]);
    expect(actorLabel(null, names, "System")).toBe("System");
    expect(actorLabel("user-1", names, "System")).toBe("alice");
    expect(actorLabel(uuid, names, "System")).toBe("8a7b6c5d");
  });
});
