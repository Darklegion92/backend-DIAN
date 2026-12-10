import { Injectable, NotFoundException } from '@nestjs/common';
import { InternalUserResponseDto } from '@/auth/application/ports/output/dtos/user-response.dto';
import { UserRepository } from '@/auth/infrastructure/persistence/repositories/user.repository';
import { Role } from '@/auth/domain/enums/role.enum';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';

@Injectable()
export class GetUserByIdUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly dealerAccessService: DealerAccessService,
  ) {}

  async execute(id: string): Promise<InternalUserResponseDto> {
    const user = await this.userRepository.findById(id);
    
    if (!user) {
      throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
    }

    const assignedCount =
      user.role === Role.DEALER
        ? await this.dealerAccessService.countAssignedCompanies(user.id)
        : 0;

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      name: user.name,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      company_document: user.company_document,
      first_name_person_responsible: user.first_name_person_responsible,
      last_name_person_responsible: user.last_name_person_responsible,
      job_title_person_responsible: user.job_title_person_responsible,
      organization_department_person_responsible: user.organization_department_person_responsible,
      document_person_responsible: user.document_person_responsible,
      max_companies: user.maxCompanies ?? null,
      assigned_companies_count: assignedCount,
    };
  }
} 