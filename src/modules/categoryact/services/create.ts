import { PrismaService } from '../../../prisma/prisma.service';
import { CreateCategoryactDto } from '../dto/create-categoryact.dto';

export async function createCategoryact(
  prisma: PrismaService,
  createCategoryactDto: CreateCategoryactDto,
) {
  return prisma.categoryAct.create({
    data: createCategoryactDto,
  });
}
