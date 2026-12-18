import { Module } from '@nestjs/common';
import { SelectshareService } from './selectshare.service';
import { SelectshareController } from './selectshare.controller';
import { PrismaService } from '../../prisma/prisma.service';

@Module({
  controllers: [SelectshareController],
  providers: [SelectshareService, PrismaService],
})
export class SelectshareModule {}
