import { prisma } from "@/lib/prisma";

type RelatedIds = {
  companyId?: string | null;
  contactId?: string | null;
  applicationId?: string | null;
};

/** Prevent cross-company links that individually pass tenant ownership checks. */
export async function validateRelatedConsistency(userId: string, ids: RelatedIds) {
  const [contact, application] = await Promise.all([
    ids.contactId
      ? prisma.contact.findFirst({
          where: { id: ids.contactId, userId },
          select: { companyId: true },
        })
      : Promise.resolve(null),
    ids.applicationId
      ? prisma.application.findFirst({
          where: { id: ids.applicationId, userId },
          select: { companyId: true },
        })
      : Promise.resolve(null),
  ]);

  if (ids.companyId && contact?.companyId && contact.companyId !== ids.companyId) {
    return "Contact does not belong to the selected company.";
  }
  if (ids.companyId && application && application.companyId !== ids.companyId) {
    return "Application does not belong to the selected company.";
  }
  if (
    !ids.companyId &&
    contact?.companyId &&
    application &&
    application.companyId !== contact.companyId
  ) {
    return "Contact and application belong to different companies.";
  }
  return null;
}
