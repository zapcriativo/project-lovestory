
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "chapter_assets": {
                  Row: {
                    "caption": string | null,"chapter_id": string,"created_at": string,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"path": string
                  }
                  ComputedFields: never
                  Insert: {
                    "caption"?: string | null,"chapter_id": string,"created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["asset_kind"],"path": string
                  }
                  Update: {
                    "caption"?: string | null,"chapter_id"?: string,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["asset_kind"],"path"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chapter_assets_chapter_id_fkey"
      columns: ["chapter_id"]
isOneToOne: false
      referencedRelation: "chapters"
      referencedColumns: ["id"]
    }
                  ]
                },"chapter_contents": {
                  Row: {
                    "body": string,"chapter_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"chapter_id": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"chapter_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chapter_contents_chapter_id_fkey"
      columns: ["chapter_id"]
isOneToOne: true
      referencedRelation: "chapters"
      referencedColumns: ["id"]
    }
                  ]
                },"chapters": {
                  Row: {
                    "created_at": string,"id": string,"narration_path": string | null,"number": number,"publish_at": string | null,"story_id": string,"title": string,"updated_at": string,"word_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"narration_path"?: string | null,"number": number,"publish_at"?: string | null,"story_id": string,"title": string,"updated_at"?: string,"word_count"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"narration_path"?: string | null,"number"?: number,"publish_at"?: string | null,"story_id"?: string,"title"?: string,"updated_at"?: string,"word_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "chapters_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chapters_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    }
                  ]
                },"generation_jobs": {
                  Row: {
                    "bible": Json | null,"context_prompt": string,"cost_usd": number,"created_at": string,"created_by": string | null,"error": string | null,"id": string,"settings": NonNullable<Json>,"status": Database["public"]['Enums']["generation_status"],"story_id": string | null,"theme": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bible"?: Json | null,"context_prompt"?: string,"cost_usd"?: number,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"id"?: string,"settings"?: NonNullable<Json>,"status"?: Database["public"]['Enums']["generation_status"],"story_id"?: string | null,"theme": string,"updated_at"?: string
                  }
                  Update: {
                    "bible"?: Json | null,"context_prompt"?: string,"cost_usd"?: number,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"id"?: string,"settings"?: NonNullable<Json>,"status"?: Database["public"]['Enums']["generation_status"],"story_id"?: string | null,"theme"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "generation_jobs_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "generation_jobs_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "generation_jobs_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    }
                  ]
                },"generation_steps": {
                  Row: {
                    "attempts": number,"chapter_number": number | null,"error": string | null,"external_id": string | null,"finished_at": string | null,"id": string,"job_id": string,"kind": Database["public"]['Enums']["generation_step_kind"],"position": number,"result": Json | null,"started_at": string | null,"status": Database["public"]['Enums']["generation_step_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"chapter_number"?: number | null,"error"?: string | null,"external_id"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id": string,"kind": Database["public"]['Enums']["generation_step_kind"],"position": number,"result"?: Json | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["generation_step_status"]
                  }
                  Update: {
                    "attempts"?: number,"chapter_number"?: number | null,"error"?: string | null,"external_id"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id"?: string,"kind"?: Database["public"]['Enums']["generation_step_kind"],"position"?: number,"result"?: Json | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["generation_step_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "generation_steps_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "generation_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"library_entries": {
                  Row: {
                    "followed_at": string,"story_id": string,"user_id": string,"via": Database["public"]['Enums']["library_via"]
                  }
                  ComputedFields: never
                  Insert: {
                    "followed_at"?: string,"story_id": string,"user_id": string,"via": Database["public"]['Enums']["library_via"]
                  }
                  Update: {
                    "followed_at"?: string,"story_id"?: string,"user_id"?: string,"via"?: Database["public"]['Enums']["library_via"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "library_entries_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "library_entries_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "library_entries_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "adult_confirmed_at": string | null,"age_verification_status": Database["public"]['Enums']["age_verification_status"],"birth_date": string | null,"created_at": string,"display_name": string | null,"id": string,"role": Database["public"]['Enums']["user_role"],"terms_accepted_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "adult_confirmed_at"?: string | null,"age_verification_status"?: Database["public"]['Enums']["age_verification_status"],"birth_date"?: string | null,"created_at"?: string,"display_name"?: string | null,"id": string,"role"?: Database["public"]['Enums']["user_role"],"terms_accepted_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "adult_confirmed_at"?: string | null,"age_verification_status"?: Database["public"]['Enums']["age_verification_status"],"birth_date"?: string | null,"created_at"?: string,"display_name"?: string | null,"id"?: string,"role"?: Database["public"]['Enums']["user_role"],"terms_accepted_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reading_progress": {
                  Row: {
                    "chapter_id": string,"position": number,"story_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "chapter_id": string,"position"?: number,"story_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "chapter_id"?: string,"position"?: number,"story_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reading_progress_chapter_id_fkey"
      columns: ["chapter_id"]
isOneToOne: false
      referencedRelation: "chapters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reading_progress_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reading_progress_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reading_progress_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"stories": {
                  Row: {
                    "cover_alt": string | null,"cover_brief": string | null,"cover_path": string | null,"created_at": string,"featured": boolean,"id": string,"premiere_at": string | null,"slug": string,"status": Database["public"]['Enums']["story_status"],"synopsis": string,"tagline": string | null,"tier": Database["public"]['Enums']["story_tier"],"title": string,"total_chapters": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string,"featured"?: boolean,"id"?: string,"premiere_at"?: string | null,"slug": string,"status"?: Database["public"]['Enums']["story_status"],"synopsis"?: string,"tagline"?: string | null,"tier"?: Database["public"]['Enums']["story_tier"],"title": string,"total_chapters"?: number,"updated_at"?: string
                  }
                  Update: {
                    "cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string,"featured"?: boolean,"id"?: string,"premiere_at"?: string | null,"slug"?: string,"status"?: Database["public"]['Enums']["story_status"],"synopsis"?: string,"tagline"?: string | null,"tier"?: Database["public"]['Enums']["story_tier"],"title"?: string,"total_chapters"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"story_tags": {
                  Row: {
                    "story_id": string,"tag_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "story_id": string,"tag_id": string
                  }
                  Update: {
                    "story_id"?: string,"tag_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "story_tags_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_tags_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_tags_tag_id_fkey"
      columns: ["tag_id"]
isOneToOne: false
      referencedRelation: "tags"
      referencedColumns: ["id"]
    }
                  ]
                },"subscriptions": {
                  Row: {
                    "cancel_at_period_end": boolean,"created_at": string,"current_period_end": string,"id": string,"provider": string,"provider_ref": string | null,"status": Database["public"]['Enums']["subscription_status"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cancel_at_period_end"?: boolean,"created_at"?: string,"current_period_end": string,"id"?: string,"provider": string,"provider_ref"?: string | null,"status": Database["public"]['Enums']["subscription_status"],"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "cancel_at_period_end"?: boolean,"created_at"?: string,"current_period_end"?: string,"id"?: string,"provider"?: string,"provider_ref"?: string | null,"status"?: Database["public"]['Enums']["subscription_status"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subscriptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"tags": {
                  Row: {
                    "id": string,"kind": Database["public"]['Enums']["tag_kind"],"name": string,"slug": string,"sort_order": number
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"kind": Database["public"]['Enums']["tag_kind"],"name": string,"slug": string,"sort_order"?: number
                  }
                  Update: {
                    "id"?: string,"kind"?: Database["public"]['Enums']["tag_kind"],"name"?: string,"slug"?: string,"sort_order"?: number
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "story_catalog": {
                  Row: {
                    "cover_alt": string | null,"cover_brief": string | null,"cover_path": string | null,"created_at": string,"featured": boolean,"id": string,"is_complete": boolean | null,"next_publish_at": string | null,"premiere_at": string | null,"published_chapters": number | null,"slug": string,"status": Database["public"]['Enums']["story_status"],"synopsis": string,"tagline": string | null,"tier": Database["public"]['Enums']["story_tier"],"title": string,"total_chapters": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                           "cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string | null,"featured"?: boolean | null,"id"?: string | null,"is_complete"?: never,"next_publish_at"?: never,"premiere_at"?: string | null,"published_chapters"?: never,"slug"?: string | null,"status"?: Database["public"]['Enums']["story_status"] | null,"synopsis"?: string | null,"tagline"?: string | null,"tier"?: Database["public"]['Enums']["story_tier"] | null,"title"?: string | null,"total_chapters"?: number | null,"updated_at"?: string | null
                         }
                        Update: {
                           "cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string | null,"featured"?: boolean | null,"id"?: string | null,"is_complete"?: never,"next_publish_at"?: never,"premiere_at"?: string | null,"published_chapters"?: never,"slug"?: string | null,"status"?: Database["public"]['Enums']["story_status"] | null,"synopsis"?: string | null,"tagline"?: string | null,"tier"?: Database["public"]['Enums']["story_tier"] | null,"title"?: string | null,"total_chapters"?: number | null,"updated_at"?: string | null
                         }
                        Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "can_read_chapter":
{ Args: { "p_chapter": string }; Returns: boolean
                           },
"can_read_media":
{ Args: { "p_name": string }; Returns: boolean
                           },
"follow_story":
{ Args: { "p_story": string }; Returns: Database["public"]['Enums']["library_via"]
                           },
"free_slots_used":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"has_premium":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_adult":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"story_is_complete":
{ Args: { "p_story": string }; Returns: boolean
                           }
          }
          Enums: {
            "age_verification_status": "pending"|"self_declared"|"verified"|"rejected","asset_kind": "image"|"audio"|"ambient","generation_status": "running"|"paused"|"done"|"failed"|"canceled","generation_step_kind": "bible"|"cover"|"chapter_text"|"chapter_image"|"narration"|"ambient","generation_step_status": "pending"|"running"|"waiting"|"done"|"failed"|"skipped","library_via": "free_slot"|"premium","story_status": "draft"|"published","story_tier": "free"|"premium","subscription_status": "active"|"canceled"|"past_due"|"expired","tag_kind": "representation"|"style"|"intensity","user_role": "reader"|"admin"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "age_verification_status": ["pending", "self_declared", "verified", "rejected"],"asset_kind": ["image", "audio", "ambient"],"generation_status": ["running", "paused", "done", "failed", "canceled"],"generation_step_kind": ["bible", "cover", "chapter_text", "chapter_image", "narration", "ambient"],"generation_step_status": ["pending", "running", "waiting", "done", "failed", "skipped"],"library_via": ["free_slot", "premium"],"story_status": ["draft", "published"],"story_tier": ["free", "premium"],"subscription_status": ["active", "canceled", "past_due", "expired"],"tag_kind": ["representation", "style", "intensity"],"user_role": ["reader", "admin"]
          }
        }
} as const
