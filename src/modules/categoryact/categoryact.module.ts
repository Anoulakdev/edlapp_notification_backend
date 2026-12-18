import { Module } from '@nestjs/common';
import { CategoryactService } from './categoryact.service';
import { CategoryactController } from './categoryact.controller';
import { PrismaService } from '../../prisma/prisma.service';

@Module({
  controllers: [CategoryactController],
  providers: [CategoryactService, PrismaService],
})
export class CategoryactModule {}
