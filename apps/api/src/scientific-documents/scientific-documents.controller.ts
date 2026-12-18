import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { requireRoles } from "../auth/roles.guard.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { buildContentDisposition } from "../modules/files/files.controller.js";
import { sendObjectContent, type ObjectContentResponse } from "../modules/files/send-object-content.js";
import { uploadInterceptorOptions } from "../modules/files/upload-limits.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import {
  createScientificDocumentPipe,
  queryScientificDocumentsPipe,
  updateScientificDocumentPipe,
  type CreateScientificDocumentDto,
  type QueryScientificDocumentsDto,
  type UpdateScientificDocumentDto,
  type UploadedDocumentFile
} from "./scientific-documents.dto.js";
import { ScientificDocumentsService } from "./scientific-documents.service.js";

type DownloadResponse = ObjectContentResponse;

const uploadInterceptor = () => FileInterceptor("file", uploadInterceptorOptions());

@Controller("api/v1/scientific-documents")
@UseGuards(SessionAuthGuard)
@ApiTags("Scientific Documents")
export class ScientificDocumentsController {
  constructor(private readonly service: ScientificDocumentsService) {}

  @Get()
  async listDocuments(@Req() request: RequestWithCurrentUser, @Query(queryScientificDocumentsPipe) query: QueryScientificDocumentsDto) {
    return { documents: await this.service.listDocuments(request.currentUser!, query) };
  }

  @Get(":id")
  async getDocument(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { document: await this.service.getDocument(request.currentUser!, id) };
  }

  @Post()
  @UseGuards(requireRoles("RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_HEAD", "SYSTEM_ADMIN"))
  @UseInterceptors(uploadInterceptor())
  async createDocument(
    @Req() request: RequestWithCurrentUser,
    @Body(createScientificDocumentPipe) body: CreateScientificDocumentDto,
    @UploadedFile() file?: UploadedDocumentFile
  ) {
    return { document: await this.service.createDocument(request.currentUser!, body, file) };
  }

  @Patch(":id")
  @UseGuards(requireRoles("RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_HEAD", "SYSTEM_ADMIN"))
  @UseInterceptors(uploadInterceptor())
  async updateDocument(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(updateScientificDocumentPipe) body: UpdateScientificDocumentDto,
    @UploadedFile() file?: UploadedDocumentFile
  ) {
    return { document: await this.service.updateDocument(request.currentUser!, id, body, file) };
  }

  @Delete(":id")
  async deleteDocument(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return await this.service.deleteDocument(request.currentUser!, id);
  }

  @Get(":id/download")
  async downloadDocument(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Res() response: DownloadResponse) {
    await this.sendDownload(response, await this.service.downloadDocument(request.currentUser!, id));
  }

  @Get(":id/versions/:versionId/download")
  async downloadVersion(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Param("versionId") versionId: string,
    @Res() response: DownloadResponse
  ) {
    await this.sendDownload(response, await this.service.downloadVersion(request.currentUser!, id, versionId));
  }

  private async sendDownload(
    response: DownloadResponse,
    file: Awaited<ReturnType<ScientificDocumentsService["downloadDocument"]>>
  ) {
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader("Content-Disposition", buildContentDisposition(file.fileName));
    await sendObjectContent(response, file.stream, file.size);
  }
}
