import type { PrismaClient } from "@prisma/client";
import { jobTitleSeeds } from "../data/job-titles";
import { normalizeJobTitle } from "./job-title-utils";

/**
 * Idempotently loads the curated role vocabulary used by the autocomplete API.
 * This is safe to run in every environment and is deliberately independent of
 * the demo workspace seed, which is gated and can exit early.
 */
export async function seedJobTitles(client: PrismaClient) {
  for (const role of jobTitleSeeds) {
    const normalizedTitle = normalizeJobTitle(role.title);
    await client.jobTitleSuggestion.upsert({
      where: { normalizedTitle },
      update: {
        title: role.title,
        category: role.category,
        popularity: role.popularity,
      },
      create: {
        title: role.title,
        normalizedTitle,
        category: role.category,
        popularity: role.popularity,
      },
    });
  }

  return jobTitleSeeds.length;
}
