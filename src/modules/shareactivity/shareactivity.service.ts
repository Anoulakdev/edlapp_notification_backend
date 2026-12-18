import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  findEdlAppActivities,
  FindEdlAppActivityOptions,
} from './services/edlApp';
import {
  findEdlCheckinActivities,
  FindEdlCheckinActivityOptions,
} from './services/edlCheckin';

@Injectable()
export class ShareactivityService {
  constructor(private prisma: PrismaService) {}

  edlApp(options?: FindEdlAppActivityOptions) {
    return findEdlAppActivities(this.prisma, options);
  }

  edlCheckin(options?: FindEdlCheckinActivityOptions) {
    return findEdlCheckinActivities(this.prisma, options);
  }
}
