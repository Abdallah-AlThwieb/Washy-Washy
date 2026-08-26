import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { NotificationsService } from './notifications.service';
import { CurrentUser } from '../../common/decorators';

@ApiTags('notifications')
@ApiBearerAuth('access-token')
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'In-app notification inbox with unread count' })
  inbox(@CurrentUser('id') userId: string, @Query('take') take?: number) {
    return this.notifications.inbox(userId, Math.min(Number(take) || 30, 100));
  }

  @Patch('read')
  @ApiOperation({ summary: 'Mark notifications read (all, or a specific set)' })
  markRead(@CurrentUser('id') userId: string, @Body('ids') ids?: string[]) {
    return this.notifications.markRead(userId, ids);
  }
}
