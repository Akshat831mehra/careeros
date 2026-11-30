import { ApplicationDetectionStatus } from "@prisma/client";
import { gmailConfigFlags } from "@/lib/gmail";
import { prisma } from "@/lib/prisma";

export type GmailStatusData = {
  connection: {
    id: string;
    email: string;
    status: string;
    scopes: string[];
    lastSyncAt: string | null;
    lastFullSyncAt: string | null;
    watchExpiration: string | null;
    lastError: string | null;
  } | null;
  pendingDetections: Array<{
    id: string;
    detectedCompany: string | null;
    detectedTitle: string | null;
    postingUrl: string | null;
    confidence: number | null;
    receivedAt: string;
    notes: string | null;
    status: string;
  }>;
  config: ReturnType<typeof gmailConfigFlags>;
};

export async function getGmailStatus(userId: string): Promise<GmailStatusData> {
  const [connection, detections] = await Promise.all([
    prisma.gmailConnection.findUnique({
      where: { userId },
      select: {
        id: true,
        email: true,
        status: true,
        scopes: true,
        lastSyncAt: true,
        lastFullSyncAt: true,
        watchExpiration: true,
        lastError: true,
      },
    }),
    prisma.applicationDetection.findMany({
      where: { userId, status: ApplicationDetectionStatus.PENDING },
      select: {
        id: true,
        detectedCompany: true,
        detectedTitle: true,
        postingUrl: true,
        confidence: true,
        receivedAt: true,
        notes: true,
        status: true,
      },
      orderBy: { receivedAt: "desc" },
      take: 20,
    }),
  ]);

  return {
    connection: connection
      ? {
          id: connection.id,
          email: connection.email,
          status: connection.status,
          scopes: connection.scopes,
          lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
          lastFullSyncAt: connection.lastFullSyncAt?.toISOString() ?? null,
          watchExpiration: connection.watchExpiration?.toISOString() ?? null,
          lastError: connection.lastError,
        }
      : null,
    pendingDetections: detections.map((detection) => ({
      ...detection,
      receivedAt: detection.receivedAt.toISOString(),
    })),
    config: gmailConfigFlags(),
  };
}
