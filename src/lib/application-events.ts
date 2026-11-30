import {
  ApplicationDetectionSource,
  ApplicationEventSource,
} from "@prisma/client";

export function applicationEventSource(detectionSource: ApplicationDetectionSource) {
  if (detectionSource === ApplicationDetectionSource.BOOKMARKLET) {
    return ApplicationEventSource.BOOKMARKLET;
  }
  if (
    detectionSource === ApplicationDetectionSource.EMAIL_AUTO ||
    detectionSource === ApplicationDetectionSource.EMAIL_CONFIRMED
  ) {
    return ApplicationEventSource.EMAIL_AUTO;
  }
  return ApplicationEventSource.MANUAL;
}
