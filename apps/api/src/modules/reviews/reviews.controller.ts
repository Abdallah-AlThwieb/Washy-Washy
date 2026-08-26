import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';

import { ReviewsService } from './reviews.service';
import { CurrentUser, Public, Roles } from '../../common/decorators';

class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(0, 600)
  comment?: string;

  @ApiPropertyOptional({ isArray: true, example: ['punctual', 'spotless'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

@ApiTags('reviews')
@Controller({ path: 'reviews', version: '1' })
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get('tags')
  @ApiOperation({ summary: 'Selectable review tags' })
  tags() {
    return { tags: ReviewsService.allowedTags };
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.CUSTOMER)
  @Post('bookings/:bookingId')
  @ApiOperation({ summary: 'Rate a completed wash (once, within 30 days)' })
  create(
    @CurrentUser('id') userId: string,
    @Param('bookingId') bookingId: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviews.create(userId, bookingId, dto);
  }

  @ApiBearerAuth('access-token')
  @Get('cleaners/:cleanerId')
  @ApiOperation({ summary: 'Recent reviews for a cleaner' })
  forCleaner(@Param('cleanerId') cleanerId: string) {
    return this.reviews.forCleaner(cleanerId);
  }
}
