import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../interfaces/auth-user.interface';
import { findAllPayment, FindAllPaymentOptions } from './services/findall';
import { dayChartPayment, DayChartPaymentOptions } from './services/daychart';
import {
  monthChartPayment,
  MonthChartPaymentOptions,
} from './services/monthchart';
import {
  branchChartPayment,
  BranchChartPaymentOptions,
} from './services/branchchart';
import {
  supplyChartPayment,
  SupplyChartPaymentOptions,
} from './services/supplychart';

@Injectable()
export class PaymentService {
  constructor(private prisma: PrismaService) {}

  findAll(user: AuthUser, query: FindAllPaymentOptions) {
    return findAllPayment(this.prisma, user, query);
  }

  selectBranch(user: AuthUser, query: FindAllPaymentOptions) {
    return findAllPayment(this.prisma, user, query);
  }

  dayChart(user: AuthUser, query: DayChartPaymentOptions) {
    return dayChartPayment(this.prisma, user, query);
  }

  monthChart(user: AuthUser, query: MonthChartPaymentOptions) {
    return monthChartPayment(this.prisma, user, query);
  }

  branchChart(query: BranchChartPaymentOptions) {
    return branchChartPayment(this.prisma, query);
  }

  supplyChart(user: AuthUser, query: SupplyChartPaymentOptions) {
    return supplyChartPayment(this.prisma, user, query);
  }
}
