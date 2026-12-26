import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SubmissionStatus } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateSubmissionDto {
  @ApiProperty({ example: 'Star Kabab & Restaurant' })
  @IsString()
  @MinLength(2)
  @MaxLength(191)
  businessName!: string;

  @ApiPropertyOptional({ example: 'https://maps.app.goo.gl/example' })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1024)
  googleMapsUrl?: string;

  @ApiPropertyOptional({ example: 'https://starkabab.com' })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(512)
  officialWebsite?: string;

  @ApiProperty({ example: 'Restaurant & Cafe' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  category!: string;

  @ApiProperty({ example: 'Bangladesh' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  country!: string;

  @ApiProperty({ example: 'Dhaka' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  city!: string;

  @ApiPropertyOptional({ example: 'Popular family restaurant in Dhanmondi.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ example: 'Nadia Rahman' })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  submitterName!: string;

  @ApiProperty({ example: 'nadia@example.com' })
  @IsEmail()
  @MaxLength(191)
  submitterEmail!: string;
}

export class ReviewSubmissionDto {
  @ApiPropertyOptional({ enum: SubmissionStatus })
  @IsOptional()
  @IsEnum(SubmissionStatus)
  status?: SubmissionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewNotes?: string;
}
