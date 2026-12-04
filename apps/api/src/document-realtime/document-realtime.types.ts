export type DocumentRealtimeScope = "scientific_document" | "related_document" | "entity_file";

export type DocumentRealtimeEventType = "document.changed" | "related_document.changed" | "entity_file.changed";

export type DocumentChangedEvent = {
  eventId: string;
  type: "document.changed";
  scope: "scientific_document";
  entityType: "scientific_document";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "status_changed" | "deleted" | "removed";
  title?: string;
  category?: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type RelatedDocumentChangedEvent = {
  eventId: string;
  type: "related_document.changed";
  scope: "related_document";
  entityType: "approved_project" | "research_proposal" | "scientific_conference";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "deleted";
  title: string;
  documentKind: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type EntityFileChangedEvent = {
  eventId: string;
  type: "entity_file.changed";
  scope: "entity_file";
  entityType: "approved_project" | "research_proposal" | "scientific_conference" | "ethics_dossier" | "acceptance_dossier";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "deleted";
  title?: string;
  fileName?: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type DocumentRealtimeEvent = DocumentChangedEvent | RelatedDocumentChangedEvent | EntityFileChangedEvent;

export type DocumentRealtimeMeta = {
  filePurpose?: string;
  uploadedById?: string;
  conferenceAccessMode?: "general" | "paper" | "proceedings";
  paperOwnerId?: string;
  previousStatus?: string;
};

export type DocumentRealtimeEnvelope = DocumentRealtimeEvent & {
  meta?: DocumentRealtimeMeta;
};
