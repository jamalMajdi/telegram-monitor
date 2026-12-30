import { query } from '../../db/pool.js';

export interface ServiceCategoryConfig {
  programmingClassificationId: string;
  studentClassificationId: string;
  programmingDestinationId: string;
  studentDestinationId: string;
}

/** Profiles are explicitly opt-in; no account IDs or destinations are hard-coded. */
export async function getServiceCategoryConfig(userId: string): Promise<ServiceCategoryConfig | null> {
  const result = await query<{
    programming_classification_id: string; student_classification_id: string;
    programming_destination_id: string; student_destination_id: string;
  }>(`select programming_classification_id, student_classification_id,
             programming_destination_id, student_destination_id
        from service_category_config where user_id=$1 and enabled`, [userId]);
  const row = result.rows[0];
  return row ? {
    programmingClassificationId: row.programming_classification_id,
    studentClassificationId: row.student_classification_id,
    programmingDestinationId: row.programming_destination_id,
    studentDestinationId: row.student_destination_id,
  } : null;
}
