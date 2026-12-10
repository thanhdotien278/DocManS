import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { buildContentDisposition } from "../modules/files/files.controller.js";
import { sendObjectContent, type ObjectContentResponse } from "../modules/files/send-object-content.js";
import { uploadInterceptorOptions } from "../modules/files/upload-limits.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import {
  createRelatedDocumentPipe,
  queryRelatedDocumentsPipe,
  updateRelatedDocumentPipe,
  type CreateRelatedDocumentDto,
  type QueryRelatedDocumentsDto,
  type UpdateRelatedDocumentDto,
  type UploadedRelatedDocumentFile
} from "./related-documents.dto.js";
import { RelatedDocumentsService } from "./related-documents.service.js";

type DownloadResponse = ObjectContentResponse;

// Chặn ngay khi stream upload vượt ngưỡng để tránh nạp tệp lớn vào bộ nhớ.
const uploadInterceptor = () => FileInterceptor("file", uploadInterceptorOptions());

@Controller("api/v1/related-documents")
@UseGuards(SessionAuthGuard)
@ApiTags("Related Documents")
export class RelatedDocumentsController {
  constructor(private readonly service: RelatedDocumentsService) {}

  @Get()
  async list(
    @Req() request: RequestWithCurrentUser,
    @Query(queryRelatedDocumentsPipe) query: QueryRelatedDocumentsDto
  ) {
    return {
      documents: await this.service.listRelatedDocuments(request.currentUser!, query)
    };
  }

  @Get(":id/download")
  async download(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Res() response: DownloadResponse
  ) {
    const file = await this.service.downloadRelatedDocument(request.currentUser!, id);
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader("Content-Disposition", buildContentDisposition(file.fileName));
    await sendObjectContent(response, file.stream, file.size);
  }

  @Get(":id")
  async detail(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return {
      document: await this.service.getRelatedDocument(request.currentUser!, id)
    };
  }

  @Post()
  @UseInterceptors(uploadInterceptor())
  async create(
    @Req() request: RequestWithCurrentUser,
    @Body(createRelatedDocumentPipe) body: CreateRelatedDocumentDto,
    @UploadedFile() file?: UploadedRelatedDocumentFile
  ) {
    return {
      document: await this.service.createRelatedDocument(request.currentUser!, body, file)
    };
  }

  @Patch(":id")
  async update(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(updateRelatedDocumentPipe) body: UpdateRelatedDocumentDto
  ) {
    return {
      document: await this.service.updateRelatedDocument(request.currentUser!, id, body)
    };
  }

  @Delete(":id")
  async remove(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return await this.service.deleteRelatedDocument(request.currentUser!, id);
  }
}
