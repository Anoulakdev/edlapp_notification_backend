import { Module } from '@nestjs/common';
import { SharecontentService } from './sharecontent.service';
import { SharecontentController } from './sharecontent.controller';
import { PrismaService } from '../../prisma/prisma.service';

@Module({
  controllers: [SharecontentController],
  providers: [SharecontentService, PrismaService],
})
export class SharecontentModule {}
