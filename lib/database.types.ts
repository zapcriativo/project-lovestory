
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
            "character_follows": {
                  Row: {
                    "character_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id": string,"created_at"?: string,"user_id": string
                  }
                  Update: {
                    "character_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_follows_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "character_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_follows_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_follows_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"character_members": {
                  Row: {
                    "couple_id": string,"member_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "couple_id": string,"member_id": string
                  }
                  Update: {
                    "couple_id"?: string,"member_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_members_couple_id_fkey"
      columns: ["couple_id"]
isOneToOne: false
      referencedRelation: "character_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_members_couple_id_fkey"
      columns: ["couple_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_members_member_id_fkey"
      columns: ["member_id"]
isOneToOne: false
      referencedRelation: "character_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_members_member_id_fkey"
      columns: ["member_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"characters": {
                  Row: {
                    "age": number | null,"avatar_alt": string | null,"avatar_path": string | null,"bio": string,"created_at": string,"id": string,"kind": Database["public"]['Enums']["character_kind"],"name": string,"origin_country": string | null,"personality": string,"slug": string,"sort_order": number,"status": Database["public"]['Enums']["story_status"],"updated_at": string,"visual": string,"voice": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "age"?: number | null,"avatar_alt"?: string | null,"avatar_path"?: string | null,"bio"?: string,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["character_kind"],"name": string,"origin_country"?: string | null,"personality"?: string,"slug": string,"sort_order"?: number,"status"?: Database["public"]['Enums']["story_status"],"updated_at"?: string,"visual"?: string,"voice"?: string | null
                  }
                  Update: {
                    "age"?: number | null,"avatar_alt"?: string | null,"avatar_path"?: string | null,"bio"?: string,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["character_kind"],"name"?: string,"origin_country"?: string | null,"personality"?: string,"slug"?: string,"sort_order"?: number,"status"?: Database["public"]['Enums']["story_status"],"updated_at"?: string,"visual"?: string,"voice"?: string | null
                  }
                  Relationships: [
                    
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
                    "attempts": number,"error": string | null,"external_id": string | null,"finished_at": string | null,"id": string,"job_id": string,"kind": Database["public"]['Enums']["generation_step_kind"],"part_number": number | null,"position": number,"result": Json | null,"started_at": string | null,"status": Database["public"]['Enums']["generation_step_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"error"?: string | null,"external_id"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id": string,"kind": Database["public"]['Enums']["generation_step_kind"],"part_number"?: number | null,"position": number,"result"?: Json | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["generation_step_status"]
                  }
                  Update: {
                    "attempts"?: number,"error"?: string | null,"external_id"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id"?: string,"kind"?: Database["public"]['Enums']["generation_step_kind"],"part_number"?: number | null,"position"?: number,"result"?: Json | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["generation_step_status"]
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
                    "followed_at": string,"story_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "followed_at"?: string,"story_id": string,"user_id": string
                  }
                  Update: {
                    "followed_at"?: string,"story_id"?: string,"user_id"?: string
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
                },"monthly_free_stories": {
                  Row: {
                    "created_at": string,"created_by": string | null,"ends_at": string,"id": string,"starts_at": string,"story_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"ends_at": string,"id"?: string,"starts_at": string,"story_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"ends_at"?: string,"id"?: string,"starts_at"?: string,"story_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "monthly_free_stories_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "monthly_free_stories_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "monthly_free_stories_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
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
                    "audio_seconds": number,"position": number,"story_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "audio_seconds"?: number,"position"?: number,"story_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "audio_seconds"?: number,"position"?: number,"story_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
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
                    "always_free": boolean,"cover_alt": string | null,"cover_brief": string | null,"cover_path": string | null,"created_at": string,"featured": boolean,"id": string,"narration_path": string | null,"narration_seconds": number | null,"narrator_voice": string | null,"publish_at": string | null,"slug": string,"status": Database["public"]['Enums']["story_status"],"synopsis": string,"tagline": string | null,"target_minutes": number | null,"title": string,"updated_at": string,"word_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "always_free"?: boolean,"cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string,"featured"?: boolean,"id"?: string,"narration_path"?: string | null,"narration_seconds"?: number | null,"narrator_voice"?: string | null,"publish_at"?: string | null,"slug": string,"status"?: Database["public"]['Enums']["story_status"],"synopsis"?: string,"tagline"?: string | null,"target_minutes"?: number | null,"title": string,"updated_at"?: string,"word_count"?: number
                  }
                  Update: {
                    "always_free"?: boolean,"cover_alt"?: string | null,"cover_brief"?: string | null,"cover_path"?: string | null,"created_at"?: string,"featured"?: boolean,"id"?: string,"narration_path"?: string | null,"narration_seconds"?: number | null,"narrator_voice"?: string | null,"publish_at"?: string | null,"slug"?: string,"status"?: Database["public"]['Enums']["story_status"],"synopsis"?: string,"tagline"?: string | null,"target_minutes"?: number | null,"title"?: string,"updated_at"?: string,"word_count"?: number
                  }
                  Relationships: [
                    
                  ]
                },"story_assets": {
                  Row: {
                    "caption": string | null,"created_at": string,"id": string,"kind": Database["public"]['Enums']["asset_kind"],"path": string,"story_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "caption"?: string | null,"created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["asset_kind"],"path": string,"story_id": string
                  }
                  Update: {
                    "caption"?: string | null,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["asset_kind"],"path"?: string,"story_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "story_assets_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_assets_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    }
                  ]
                },"story_characters": {
                  Row: {
                    "character_id": string,"role": string,"story_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id": string,"role"?: string,"story_id": string
                  }
                  Update: {
                    "character_id"?: string,"role"?: string,"story_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "story_characters_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "character_catalog"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_characters_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_characters_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_characters_story_id_fkey"
      columns: ["story_id"]
isOneToOne: false
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    }
                  ]
                },"story_contents": {
                  Row: {
                    "body": string,"listen_plan": Json | null,"main_scene": Json | null,"sample": string | null,"story_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"listen_plan"?: Json | null,"main_scene"?: Json | null,"sample"?: never,"story_id": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"listen_plan"?: Json | null,"main_scene"?: Json | null,"sample"?: never,"story_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "story_contents_story_id_fkey"
      columns: ["story_id"]
isOneToOne: true
      referencedRelation: "stories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "story_contents_story_id_fkey"
      columns: ["story_id"]
isOneToOne: true
      referencedRelation: "story_catalog"
      referencedColumns: ["id"]
    }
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
            "character_catalog": {
                  Row: {
                    "age": number | null,"avatar_alt": string | null,"avatar_path": string | null,"bio": string,"created_at": string,"id": string,"kind": Database["public"]['Enums']["character_kind"],"latest_publish_at": string | null,"name": string,"origin_country": string | null,"origins": (string)[] | null,"personality": string,"protagonist_stories": number | null,"published_stories": number | null,"slug": string,"sort_order": number,"status": Database["public"]['Enums']["story_status"],"updated_at": string,"visual": string,"voice": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "age"?: number | null,"avatar_alt"?: string | null,"avatar_path"?: string | null,"bio"?: string | null,"created_at"?: string | null,"id"?: string | null,"kind"?: Database["public"]['Enums']["character_kind"] | null,"latest_publish_at"?: never,"name"?: string | null,"origin_country"?: string | null,"origins"?: never,"personality"?: string | null,"protagonist_stories"?: never,"published_stories"?: never,"slug"?: string | null,"sort_order"?: number | null,"status"?: Database["public"]['Enums']["story_status"] | null,"updated_at"?: string | null,"visual"?: string | null,"voice"?: string | null
                         }
                        Update: {
                           "age"?: number | null,"avatar_alt"?: string | null,"avatar_path"?: string | null,"bio"?: string | null,"created_at"?: string | null,"id"?: string | null,"kind"?: Database["public"]['Enums']["character_kind"] | null,"latest_publish_at"?: never,"name"?: string | null,"origin_country"?: string | null,"origins"?: never,"personality"?: string | null,"protagonist_stories"?: never,"published_stories"?: never,"slug"?: string | null,"sort_order"?: number | null,"status"?: Database["public"]['Enums']["story_status"] | null,"updated_at"?: string | null,"visual"?: string | null,"voice"?: string | null
                         }
                        Relationships: [
                    
                  ]
                },"story_catalog": {
                  Row: {
                    "always_free": boolean,"cover_alt": string | null,"cover_brief": string | null,"cover_path": string | null,"created_at": string,"featured": boolean,"free_since": string | null,"free_until": string | null,"has_narration": boolean | null,"id": string,"is_free_now": boolean | null,"narration_seconds": number | null,"publish_at": string | null,"slug": string,"status": Database["public"]['Enums']["story_status"],"synopsis": string,"tagline": string | null,"target_minutes": number | null,"title": string,"updated_at": string,"word_count": number
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "add_generation_cost":
{ Args: { "p_job": string,"p_usd": number }; Returns: undefined
                           },
"can_read_full":
{ Args: { "p_story": string }; Returns: boolean
                           },
"can_read_story_media":
{ Args: { "p_name": string }; Returns: boolean
                           },
"count_words":
{ Args: { "p_body": string }; Returns: number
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
"is_free_now":
{ Args: { "p_story": string }; Returns: boolean
                           },
"is_known_voice":
{ Args: { "p_voice": string }; Returns: boolean
                           },
"story_access":
{ Args: { "p_story": string }; Returns: string
                           },
"story_is_released":
{ Args: { "p_story": string }; Returns: boolean
                           },
"story_sample":
{ Args: { "p_story": string }; Returns: {
              "sample": string,"sample_ratio": number
            }[]
                           },
"story_sample_cut":
{ Args: { "p_body": string,"p_fraction"?: number }; Returns: string
                           },
"story_sample_ratios":
{ Args: { "p_stories": (string)[] }; Returns: {
              "sample_ratio": number,"story_id": string
            }[]
                           },
"story_text_chunks":
{ Args: { "p_body": string }; Returns: (string)[]
                           },
"story_text_weight":
{ Args: { "p_body": string }; Returns: number
                           }
          }
          Enums: {
            "age_verification_status": "pending"|"self_declared"|"verified"|"rejected","asset_kind": "image"|"audio"|"ambient"|"intimate_image"|"music"|"listen_image","character_kind": "individual"|"couple","generation_status": "running"|"paused"|"done"|"failed"|"canceled","generation_step_kind": "bible"|"cover"|"chapter_text"|"chapter_image"|"narration"|"ambient"|"outline"|"part_text"|"scene_image"|"avatars"|"intimate_scene"|"intimate_image"|"music"|"listen_images","generation_step_status": "pending"|"running"|"waiting"|"done"|"failed"|"skipped","story_status": "draft"|"published","subscription_status": "active"|"canceled"|"past_due"|"expired","tag_kind": "representation"|"style"|"intensity","user_role": "reader"|"admin"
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
            "age_verification_status": ["pending", "self_declared", "verified", "rejected"],"asset_kind": ["image", "audio", "ambient", "intimate_image", "music", "listen_image"],"character_kind": ["individual", "couple"],"generation_status": ["running", "paused", "done", "failed", "canceled"],"generation_step_kind": ["bible", "cover", "chapter_text", "chapter_image", "narration", "ambient", "outline", "part_text", "scene_image", "avatars", "intimate_scene", "intimate_image", "music", "listen_images"],"generation_step_status": ["pending", "running", "waiting", "done", "failed", "skipped"],"story_status": ["draft", "published"],"subscription_status": ["active", "canceled", "past_due", "expired"],"tag_kind": ["representation", "style", "intensity"],"user_role": ["reader", "admin"]
          }
        }
} as const
