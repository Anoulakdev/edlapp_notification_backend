import { PrismaService } from '../../../prisma/prisma.service';
import { CreateSelectshareDto } from '../dto/create-selectshare.dto';

export async function createSelectshare(
  prisma: PrismaService,
  createSelectshareDto: CreateSelectshareDto,
) {
  return prisma.selectShare.create({
    data: createSelectshareDto,
  });
}
