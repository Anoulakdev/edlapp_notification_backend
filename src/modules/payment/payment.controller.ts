import { Controller, Get, Query, UseGuards, Req } from '@nestjs/common';
import { PaymentService } from './payment.service';
import type { UserRequest } from '../../interfaces/user-request.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Get()
  @Roles(10)
  findAll(
    @Req() req: UserRequest,
    @Query('accountNo') accountNo?: string,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
    @Query('status') status?: string,
    @Query('supplyDesc') supplyDesc?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.paymentService.findAll(req.user, {
      accountNo,
      paymentDateFrom,
      paymentDateTo,
      status,
      supplyDesc,
      page,
      pageSize,
    });
  }

  @Get('selectbranch')
  @Roles(9)
  selectBranch(
    @Req() req: UserRequest,
    @Query('branchId') branchId?: string,
    @Query('accountNo') accountNo?: string,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
    @Query('status') status?: string,
    @Query('supplyDesc') supplyDesc?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.paymentService.findAll(req.user, {
      branchId,
      accountNo,
      paymentDateFrom,
      paymentDateTo,
      status,
      supplyDesc,
      page,
      pageSize,
    });
  }

  @Get('daychart')
  @Roles(10)
  dayChart(
    @Req() req: UserRequest,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
  ) {
    return this.paymentService.dayChart(req.user, {
      paymentDateFrom,
      paymentDateTo,
      status: 'SUCCESS',
    });
  }

  @Get('daychart/selectbranch')
  @Roles(9)
  dayChartSelectBranch(
    @Req() req: UserRequest,
    @Query('branchId') branchId?: string,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
  ) {
    return this.paymentService.dayChart(req.user, {
      branchId,
      paymentDateFrom,
      paymentDateTo,
      status: 'SUCCESS',
    });
  }

  @Get('monthchart')
  @Roles(10)
  monthChart(@Req() req: UserRequest, @Query('year') year?: number) {
    return this.paymentService.monthChart(req.user, {
      year,
      status: 'SUCCESS',
    });
  }

  @Get('monthchart/selectbranch')
  @Roles(9)
  monthChartSelectBranch(
    @Req() req: UserRequest,
    @Query('branchId') branchId?: string,
    @Query('year') year?: number,
  ) {
    return this.paymentService.monthChart(req.user, {
      branchId,
      year,
      status: 'SUCCESS',
    });
  }

  @Get('branchchart')
  @Roles(9)
  branchChart(@Query('date') date?: string) {
    return this.paymentService.branchChart({
      date,
      status: 'SUCCESS',
    });
  }

  @Get('supplychart')
  @Roles(10)
  supplyChart(
    @Req() req: UserRequest,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
  ) {
    return this.paymentService.supplyChart(req.user, {
      paymentDateFrom,
      paymentDateTo,
      status: 'SUCCESS',
    });
  }

  @Get('supplychart/selectbranch')
  @Roles(9)
  supplyChartSelectBranch(
    @Req() req: UserRequest,
    @Query('branchId') branchId?: string,
    @Query('paymentDateFrom') paymentDateFrom?: string,
    @Query('paymentDateTo') paymentDateTo?: string,
  ) {
    return this.paymentService.supplyChart(req.user, {
      branchId,
      paymentDateFrom,
      paymentDateTo,
      status: 'SUCCESS',
    });
  }
}
