import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUrl, Max, Min } from 'class-validator';

export class StartScanDto {
  @ApiProperty({ example: 'https://example-business.com' })
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  targetUrl!: string;

  @ApiPropertyOptional({ description: 'Optional official website URL when targetUrl is a Google Maps link' })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  websiteUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  businessId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  submissionId?: string;

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxPages?: number;

  @ApiPropertyOptional({ default: 2 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(4)
  maxDepth?: number;
}
