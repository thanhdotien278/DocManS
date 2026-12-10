import { Controller, Header, Req, Sse, UseGuards, type MessageEvent } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Observable } from "rxjs";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { readSessionCookie } from "../auth/session-cookie.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import { DocumentRealtimeService } from "./document-realtime.service.js";

@Controller("api/v1/documents")
@UseGuards(SessionAuthGuard)
@ApiTags("Documents (Realtime)")
export class DocumentRealtimeController {
  constructor(private readonly realtime: DocumentRealtimeService) {}

  @Sse("stream")
  @Header("X-Accel-Buffering", "no")
  @Header("Cache-Control", "no-cache, no-transform")
  stream(@Req() request: RequestWithCurrentUser & { headers?: { cookie?: string } }): Observable<MessageEvent> {
    const sessionToken = readSessionCookie(request.headers?.cookie);
    return this.realtime.streamForUser(request.currentUser!, undefined, sessionToken);
  }
}
