import { Module } from '@nestjs/common';
import { ShareactivityService } from './shareactivity.service';
import { ShareactivityController } from './shareactivity.controller';
import { PrismaService } from '../../prisma/prisma.service';

@Module({
  controllers: [ShareactivityController],
  providers: [ShareactivityService, PrismaService],
})
export class ShareactivityModule {}
