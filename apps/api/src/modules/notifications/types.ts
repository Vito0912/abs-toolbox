export interface DeliveryJobPayload {
  deliveryId: string;
  channelId: string;
  templateId: string;
  context: Record<string, unknown>;
  message?: { title: string; body: string };
}

export interface NotificationMediaContext {
  title: string;
  author: string | null;
  duration: number | null;
  libraryId: string | null;
  library: { name: string | null };
}
