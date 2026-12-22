import { Injectable } from '@nestjs/common';
import { CreateSharecontentDto } from './dto/create-sharecontent.dto';
import { UpdateSharecontentDto } from './dto/update-sharecontent.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { createSharecontent } from './services/create';
import {
  findAllSharecontent,
  FindAllSharecontentOptions,
} from './services/findall';
import { findOneSharecontent } from './services/findone';
import { updateSharecontent } from './services/update';
import { removeSharecontent } from './services/remove';
import {
  findSharecontentHistory,
  FindSharecontentHistoryOptions,
} from './services/history';

@Injectable()
export class SharecontentService {
  constructor(private prisma: PrismaService) {}

  create(
    createSharecontentDto: CreateSharecontentDto,
    shareImgFilename?: string,
  ) {
    return createSharecontent(
      this.prisma,
      createSharecontentDto,
      shareImgFilename,
    );
  }

  findAll(options: FindAllSharecontentOptions) {
    return findAllSharecontent(this.prisma, options);
  }

  history(options?: FindSharecontentHistoryOptions) {
    return findSharecontentHistory(this.prisma, options);
  }

  findOne(id: number) {
    return findOneSharecontent(this.prisma, id);
  }

  update(id: number, updateSharecontentDto: UpdateSharecontentDto) {
    return updateSharecontent(this.prisma, id, updateSharecontentDto);
  }

  remove(id: number) {
    return removeSharecontent(this.prisma, id);
  }
}
