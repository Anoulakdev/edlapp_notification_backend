import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  Query,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SharecontentService } from './sharecontent.service';
import { CreateSharecontentDto } from './dto/create-sharecontent.dto';
import { UpdateSharecontentDto } from './dto/update-sharecontent.dto';
import { multerConfig } from '../../config/multer.config';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sharecontents')
export class SharecontentController {
  constructor(private readonly sharecontentService: SharecontentService) {}

  @Post()
  @UseInterceptors(FileInterceptor('shareImg', multerConfig('share')))
  @Roles(7)
  create(
    @UploadedFile() shareImg: Express.Multer.File,
    @Body() createSharecontentDto: CreateSharecontentDto,
  ) {
    if (!shareImg) {
      throw new BadRequestException('shareImg is required');
    }

    const shareImgFilename = shareImg.filename;
    createSharecontentDto.shareImg = shareImgFilename;

    return this.sharecontentService.create(
      createSharecontentDto,
      shareImgFilename,
    );
  }

  @Get()
  @Roles(7)
  findAll(
    @Query('userCheckinId', ParseIntPipe) userCheckinId: number,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('activityId') activityId?: number,
  ) {
    return this.sharecontentService.findAll({
      page,
      limit,
      search,
      activityId,
      userCheckinId,
    });
  }

  @Get('history')
  @Roles(8)
  history(
    @Query('activityId') activityId?: number,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
  ) {
    return this.sharecontentService.history({
      activityId,
      page,
      limit,
      search,
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.sharecontentService.findOne(id);
  }

  @Put(':id')
  @UseInterceptors(FileInterceptor('shareImg', multerConfig('share')))
  @Roles(7)
  update(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() shareImg: Express.Multer.File,
    @Body() updateSharecontentDto: UpdateSharecontentDto,
  ) {
    if (shareImg) {
      updateSharecontentDto.shareImg = shareImg.filename;
    }
    return this.sharecontentService.update(id, updateSharecontentDto);
  }

  @Delete(':id')
  @Roles(7)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.sharecontentService.remove(id);
  }
}
