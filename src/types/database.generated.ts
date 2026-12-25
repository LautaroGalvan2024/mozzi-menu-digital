export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      product_families: {
        Row: {
          id: string
          restaurant_id: string
          category_id: string
          code: string
          name: string
          description: string
          image_path: string | null
          axes: string[]
          active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          restaurant_id: string
          category_id: string
          code: string
          name: string
          description?: string
          image_path?: string | null
          axes: string[]
          active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          restaurant_id?: string
          category_id?: string
          code?: string
          name?: string
          description?: string
          image_path?: string | null
          axes?: string[]
          active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: Database["public"]["Enums"]["audit_action"]
          actor_user_id: string | null
          after_data: Json | null
          before_data: Json | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          metadata: Json
          restaurant_id: string | null
        }
        Insert: {
          action: Database["public"]["Enums"]["audit_action"]
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          metadata?: Json
          restaurant_id?: string | null
        }
        Update: {
          action?: Database["public"]["Enums"]["audit_action"]
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          metadata?: Json
          restaurant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      business_hours: {
        Row: {
          active: boolean
          closes_at: string
          created_at: string
          day_of_week: number
          id: string
          opens_at: string
          restaurant_id: string
          slot_index: number
          spans_next_day: boolean
          updated_at: string
        }
        Insert: {
          active?: boolean
          closes_at: string
          created_at?: string
          day_of_week: number
          id?: string
          opens_at: string
          restaurant_id: string
          slot_index: number
          spans_next_day?: boolean
          updated_at?: string
        }
        Update: {
          active?: boolean
          closes_at?: string
          created_at?: string
          day_of_week?: number
          id?: string
          opens_at?: string
          restaurant_id?: string
          slot_index?: number
          spans_next_day?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_hours_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string
          id: string
          icon_key: string | null
          image_path: string | null
          name: string
          restaurant_id: string
          slug: string
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string
          id?: string
          icon_key?: string | null
          image_path?: string | null
          name: string
          restaurant_id: string
          slug: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string
          id?: string
          icon_key?: string | null
          image_path?: string | null
          name?: string
          restaurant_id?: string
          slug?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "categories_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_zones: {
        Row: {
          active: boolean
          created_at: string
          delivery_fee_cents: number
          description: string
          free_shipping_from_cents: number | null
          id: string
          minimum_order_cents: number
          name: string
          restaurant_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          delivery_fee_cents?: number
          description?: string
          free_shipping_from_cents?: number | null
          id?: string
          minimum_order_cents?: number
          name: string
          restaurant_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          delivery_fee_cents?: number
          description?: string
          free_shipping_from_cents?: number | null
          id?: string
          minimum_order_cents?: number
          name?: string
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_zones_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      image_assets: {
        Row: {
          bucket: string
          created_at: string
          created_by: string
          deleted_at: string | null
          entity_id: string | null
          entity_type: string
          height: number
          id: string
          mime_type: string
          path: string
          restaurant_id: string
          size_bytes: number
          width: number
        }
        Insert: {
          bucket?: string
          created_at?: string
          created_by: string
          deleted_at?: string | null
          entity_id?: string | null
          entity_type: string
          height: number
          id?: string
          mime_type: string
          path: string
          restaurant_id: string
          size_bytes: number
          width: number
        }
        Update: {
          bucket?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          entity_id?: string | null
          entity_type?: string
          height?: number
          id?: string
          mime_type?: string
          path?: string
          restaurant_id?: string
          size_bytes?: number
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "image_assets_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_balances: {
        Row: {
          on_hand: number
          product_id: string
          reserved: number
          restaurant_id: string
          updated_at: string
          version: number
        }
        Insert: {
          on_hand?: number
          product_id: string
          reserved?: number
          restaurant_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          on_hand?: number
          product_id?: string
          reserved?: number
          restaurant_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_balances_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      inventory_counts: {
        Row: {
          actor_user_id: string
          evidence: Json | null
          finish_hash: string | null
          finished_at: string | null
          id: string
          reason: string
          restaurant_id: string
          result: Json | null
          started_at: string
        }
        Insert: {
          actor_user_id: string
          evidence?: Json | null
          finish_hash?: string | null
          finished_at?: string | null
          id: string
          reason: string
          restaurant_id: string
          result?: Json | null
          started_at?: string
        }
        Update: {
          actor_user_id?: string
          evidence?: Json | null
          finish_hash?: string | null
          finished_at?: string | null
          id?: string
          reason?: string
          restaurant_id?: string
          result?: Json | null
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_counts_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_movements: {
        Row: {
          created_at: string
          delta_on_hand: number
          delta_reserved: number
          id: string
          initializes_balance: boolean
          on_hand_after: number
          operation_id: string
          product_id: string
          reserved_after: number
          restaurant_id: string
          returned_quantity: number
        }
        Insert: {
          created_at?: string
          delta_on_hand: number
          delta_reserved: number
          id?: string
          initializes_balance?: boolean
          on_hand_after: number
          operation_id: string
          product_id: string
          reserved_after: number
          restaurant_id: string
          returned_quantity?: number
        }
        Update: {
          created_at?: string
          delta_on_hand?: number
          delta_reserved?: number
          id?: string
          initializes_balance?: boolean
          on_hand_after?: number
          operation_id?: string
          product_id?: string
          reserved_after?: number
          restaurant_id?: string
          returned_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_operation_id_restaurant_id_fkey"
            columns: ["operation_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "inventory_operations"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "inventory_movements_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      inventory_operations: {
        Row: {
          actor_user_id: string | null
          created_at: string
          external_reference: string | null
          id: string
          idempotency_key: string
          kind: string
          order_id: string | null
          reason: string
          request_hash: string
          restaurant_id: string
          result: Json
          source_operation_id: string | null
          actor_type: string
        }
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          external_reference?: string | null
          id: string
          idempotency_key: string
          kind: string
          order_id?: string | null
          reason: string
          request_hash: string
          restaurant_id: string
          result: Json
          source_operation_id?: string | null
          actor_type?: string
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          external_reference?: string | null
          id?: string
          idempotency_key?: string
          kind?: string
          order_id?: string | null
          reason?: string
          request_hash?: string
          restaurant_id?: string
          result?: Json
          source_operation_id?: string | null
          actor_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_operations_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "inventory_operations_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_operations_source_operation_id_restaurant_id_fkey"
            columns: ["source_operation_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "inventory_operations"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      order_events: {
        Row: {
          actor_type: Database["public"]["Enums"]["order_actor_type"]
          actor_user_id: string | null
          created_at: string
          event_type: string
          from_status: Database["public"]["Enums"]["order_status"] | null
          id: string
          metadata: Json
          order_id: string
          restaurant_id: string
          to_status: Database["public"]["Enums"]["order_status"] | null
        }
        Insert: {
          actor_type: Database["public"]["Enums"]["order_actor_type"]
          actor_user_id?: string | null
          created_at?: string
          event_type: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: string
          metadata?: Json
          order_id: string
          restaurant_id: string
          to_status?: Database["public"]["Enums"]["order_status"] | null
        }
        Update: {
          actor_type?: Database["public"]["Enums"]["order_actor_type"]
          actor_user_id?: string | null
          created_at?: string
          event_type?: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: string
          metadata?: Json
          order_id?: string
          restaurant_id?: string
          to_status?: Database["public"]["Enums"]["order_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "order_events_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_events_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_inventory_lines: {
        Row: {
          order_id: string
          order_item_id: string
          product_id: string
          quantity: number
          restaurant_id: string
          stock_tracked: boolean
        }
        Insert: {
          order_id: string
          order_item_id: string
          product_id: string
          quantity: number
          restaurant_id: string
          stock_tracked?: boolean
        }
        Update: {
          order_id?: string
          order_item_id?: string
          product_id?: string
          quantity?: number
          restaurant_id?: string
          stock_tracked?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "order_inventory_lines_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_inventory_lines_order_item_id_restaurant_id_fkey"
            columns: ["order_item_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_inventory_lines_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      order_item_options: {
        Row: {
          created_at: string
          group_name_snapshot: string
          id: string
          option_name_snapshot: string
          order_item_id: string
          price_delta_cents: number
          product_option_id: string | null
          restaurant_id: string
        }
        Insert: {
          created_at?: string
          group_name_snapshot: string
          id?: string
          option_name_snapshot: string
          order_item_id: string
          price_delta_cents: number
          product_option_id?: string | null
          restaurant_id: string
        }
        Update: {
          created_at?: string
          group_name_snapshot?: string
          id?: string
          option_name_snapshot?: string
          order_item_id?: string
          price_delta_cents?: number
          product_option_id?: string | null
          restaurant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_item_options_order_item_id_restaurant_id_fkey"
            columns: ["order_item_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_item_options_product_option_id_restaurant_id_fkey"
            columns: ["product_option_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "product_options"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_item_options_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          base_subtotal_cents: number
          created_at: string
          id: string
          line_total_cents: number
          notes: string | null
          options_total_unit_cents: number
          order_id: string
          pricing_breakdown_snapshot: Json
          pricing_mode_snapshot: string
          product_code_snapshot: string
          product_id: string | null
          product_name_snapshot: string
          quantity: number
          restaurant_id: string
          unit_price_cents: number
          family_name_snapshot: string | null
          variant_attributes_snapshot: Json
        }
        Insert: {
          base_subtotal_cents: number
          created_at?: string
          id?: string
          line_total_cents: number
          notes?: string | null
          options_total_unit_cents?: number
          order_id: string
          pricing_breakdown_snapshot: Json
          pricing_mode_snapshot: string
          product_code_snapshot: string
          product_id?: string | null
          product_name_snapshot: string
          quantity: number
          restaurant_id: string
          unit_price_cents: number
          family_name_snapshot?: string | null
          variant_attributes_snapshot?: Json
        }
        Update: {
          base_subtotal_cents?: number
          created_at?: string
          id?: string
          line_total_cents?: number
          notes?: string | null
          options_total_unit_cents?: number
          order_id?: string
          pricing_breakdown_snapshot?: Json
          pricing_mode_snapshot?: string
          product_code_snapshot?: string
          product_id?: string | null
          product_name_snapshot?: string
          quantity?: number
          restaurant_id?: string
          unit_price_cents?: number
          family_name_snapshot?: string | null
          variant_attributes_snapshot?: Json
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_items_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_items_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      sellers: {
        Row: {
          id: string
          restaurant_id: string
          name: string
          whatsapp_phone: string
          image_path: string | null
          active: boolean
          menu_enabled: boolean
          store_enabled: boolean
          created_at: string
        }
        Insert: {
          id: string
          restaurant_id: string
          name: string
          whatsapp_phone: string
          image_path?: string | null
          active?: boolean
          menu_enabled?: boolean
          store_enabled?: boolean
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["sellers"]["Insert"]>
        Relationships: [
          {
            foreignKeyName: "sellers_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          estimated_delivery_date: string | null
          seller_id: string | null
          seller_name: string | null
          seller_whatsapp_phone: string | null
          accepted_at: string | null
          accepted_by: string | null
          action_id: string
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          completed_at: string | null
          completed_by: string | null
          created_at: string
          currency_code: string
          customer_name: string
          customer_notes: string | null
          customer_phone: string
          delivery_address: string | null
          delivery_apartment: string | null
          delivery_city: string | null
          delivery_fee_cents: number
          delivery_floor: string | null
          delivery_neighborhood: string | null
          delivery_reference: string | null
          delivery_zone_id: string | null
          discount_cents: number
          display_number: string
          expires_at: string | null
          fulfillment_type: Database["public"]["Enums"]["fulfillment_type"]
          id: string
          idempotency_key: string
          inventory_outcome: string
          inventory_policy_version: number | null
          inventory_tracked: boolean
          payment_account_holder_snapshot: string | null
          payment_adjustment_bps_snapshot: number
          payment_adjustment_fixed_cents_snapshot: number
          payment_adjustment_scope_snapshot: Database["public"]["Enums"]["payment_adjustment_scope"]
          payment_adjustment_type_snapshot: Database["public"]["Enums"]["payment_adjustment_type"]
          payment_bank_name_snapshot: string | null
          payment_instructions_snapshot: string | null
          payment_method_id: string
          payment_method_name_snapshot: string
          payment_transfer_alias_snapshot: string | null
          replacement_reason: string | null
          replaces_order_id: string | null
          restaurant_id: string
          root_order_id: string | null
          status: Database["public"]["Enums"]["order_status"]
          subtotal_cents: number
          surcharge_cents: number
          total_cents: number
          updated_at: string
          whatsapp_opened_at: string | null
          channel: string
          checkout_mode: string
          payment_status: string
        }
        Insert: {
          estimated_delivery_date?: string | null
          seller_id?: string | null
          seller_name?: string | null
          seller_whatsapp_phone?: string | null
          accepted_at?: string | null
          accepted_by?: string | null
          action_id?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          currency_code: string
          customer_name: string
          customer_notes?: string | null
          customer_phone: string
          delivery_address?: string | null
          delivery_apartment?: string | null
          delivery_city?: string | null
          delivery_fee_cents?: number
          delivery_floor?: string | null
          delivery_neighborhood?: string | null
          delivery_reference?: string | null
          delivery_zone_id?: string | null
          discount_cents?: number
          display_number: string
          expires_at?: string | null
          fulfillment_type: Database["public"]["Enums"]["fulfillment_type"]
          id?: string
          idempotency_key: string
          inventory_outcome?: string
          inventory_policy_version?: number | null
          inventory_tracked?: boolean
          payment_account_holder_snapshot?: string | null
          payment_adjustment_bps_snapshot: number
          payment_adjustment_fixed_cents_snapshot: number
          payment_adjustment_scope_snapshot: Database["public"]["Enums"]["payment_adjustment_scope"]
          payment_adjustment_type_snapshot: Database["public"]["Enums"]["payment_adjustment_type"]
          payment_bank_name_snapshot?: string | null
          payment_instructions_snapshot?: string | null
          payment_method_id: string
          payment_method_name_snapshot: string
          payment_transfer_alias_snapshot?: string | null
          replacement_reason?: string | null
          replaces_order_id?: string | null
          restaurant_id: string
          root_order_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_cents: number
          surcharge_cents?: number
          total_cents: number
          updated_at?: string
          whatsapp_opened_at?: string | null
          channel?: string
          checkout_mode?: string
          payment_status?: string
        }
        Update: {
          estimated_delivery_date?: string | null
          seller_id?: string | null
          seller_name?: string | null
          seller_whatsapp_phone?: string | null
          accepted_at?: string | null
          accepted_by?: string | null
          action_id?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          currency_code?: string
          customer_name?: string
          customer_notes?: string | null
          customer_phone?: string
          delivery_address?: string | null
          delivery_apartment?: string | null
          delivery_city?: string | null
          delivery_fee_cents?: number
          delivery_floor?: string | null
          delivery_neighborhood?: string | null
          delivery_reference?: string | null
          delivery_zone_id?: string | null
          discount_cents?: number
          display_number?: string
          expires_at?: string | null
          fulfillment_type?: Database["public"]["Enums"]["fulfillment_type"]
          id?: string
          idempotency_key?: string
          inventory_outcome?: string
          inventory_policy_version?: number | null
          inventory_tracked?: boolean
          payment_account_holder_snapshot?: string | null
          payment_adjustment_bps_snapshot?: number
          payment_adjustment_fixed_cents_snapshot?: number
          payment_adjustment_scope_snapshot?: Database["public"]["Enums"]["payment_adjustment_scope"]
          payment_adjustment_type_snapshot?: Database["public"]["Enums"]["payment_adjustment_type"]
          payment_bank_name_snapshot?: string | null
          payment_instructions_snapshot?: string | null
          payment_method_id?: string
          payment_method_name_snapshot?: string
          payment_transfer_alias_snapshot?: string | null
          replacement_reason?: string | null
          replaces_order_id?: string | null
          restaurant_id?: string
          root_order_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_cents?: number
          surcharge_cents?: number
          total_cents?: number
          updated_at?: string
          whatsapp_opened_at?: string | null
          channel?: string
          checkout_mode?: string
          payment_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_seller_tenant_fkey"
            columns: ["restaurant_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "sellers"
            referencedColumns: ["restaurant_id", "id"]
          },
          {
            foreignKeyName: "orders_delivery_zone_id_restaurant_id_fkey"
            columns: ["delivery_zone_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "delivery_zones"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_payment_method_id_restaurant_id_fkey"
            columns: ["payment_method_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "payment_methods"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_replaces_order_id_restaurant_id_fkey"
            columns: ["replaces_order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_root_order_id_restaurant_id_fkey"
            columns: ["root_order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          account_holder: string | null
          active: boolean
          adjustment_bps: number
          adjustment_fixed_cents: number
          adjustment_scope: Database["public"]["Enums"]["payment_adjustment_scope"]
          adjustment_type: Database["public"]["Enums"]["payment_adjustment_type"]
          bank_name: string | null
          code: string
          created_at: string
          description: string
          id: string
          instructions: string | null
          name: string
          restaurant_id: string
          sort_order: number
          transfer_alias: string | null
          updated_at: string
          provider: string | null
        }
        Insert: {
          account_holder?: string | null
          active?: boolean
          adjustment_bps?: number
          adjustment_fixed_cents?: number
          adjustment_scope?: Database["public"]["Enums"]["payment_adjustment_scope"]
          adjustment_type?: Database["public"]["Enums"]["payment_adjustment_type"]
          bank_name?: string | null
          code: string
          created_at?: string
          description?: string
          id?: string
          instructions?: string | null
          name: string
          restaurant_id: string
          sort_order?: number
          transfer_alias?: string | null
          updated_at?: string
          provider?: string | null
        }
        Update: {
          account_holder?: string | null
          active?: boolean
          adjustment_bps?: number
          adjustment_fixed_cents?: number
          adjustment_scope?: Database["public"]["Enums"]["payment_adjustment_scope"]
          adjustment_type?: Database["public"]["Enums"]["payment_adjustment_type"]
          bank_name?: string | null
          code?: string
          created_at?: string
          description?: string
          id?: string
          instructions?: string | null
          name?: string
          restaurant_id?: string
          sort_order?: number
          transfer_alias?: string | null
          updated_at?: string
          provider?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_user_roles: {
        Row: {
          created_at: string
          created_by: string | null
          role: Database["public"]["Enums"]["platform_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          role: Database["public"]["Enums"]["platform_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          role?: Database["public"]["Enums"]["platform_role"]
          user_id?: string
        }
        Relationships: []
      }
      product_option_groups: {
        Row: {
          active: boolean
          code: string | null
          created_at: string
          id: string
          max_select: number
          min_select: number
          name: string
          product_id: string
          required: boolean
          restaurant_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          code?: string | null
          created_at?: string
          id?: string
          max_select?: number
          min_select?: number
          name: string
          product_id: string
          required?: boolean
          restaurant_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          code?: string | null
          created_at?: string
          id?: string
          max_select?: number
          min_select?: number
          name?: string
          product_id?: string
          required?: boolean
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_option_groups_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "product_option_groups_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_options: {
        Row: {
          active: boolean
          code: string | null
          created_at: string
          id: string
          name: string
          option_group_id: string
          price_delta_cents: number
          restaurant_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          code?: string | null
          created_at?: string
          id?: string
          name: string
          option_group_id: string
          price_delta_cents?: number
          restaurant_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          code?: string | null
          created_at?: string
          id?: string
          name?: string
          option_group_id?: string
          price_delta_cents?: number
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_options_option_group_id_restaurant_id_fkey"
            columns: ["option_group_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "product_option_groups"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "product_options_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_quantity_prices: {
        Row: {
          active: boolean
          created_at: string
          id: string
          product_id: string
          quantity: number
          restaurant_id: string
          total_price_cents: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          product_id: string
          quantity: number
          restaurant_id: string
          total_price_cents: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          product_id?: string
          quantity?: number
          restaurant_id?: string
          total_price_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_quantity_prices_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "product_quantity_prices_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          edit_revision: number
          quantity_threshold_minimum: number | null
          quantity_threshold_unit_price_cents: number | null
          active: boolean
          available: boolean
          base_price_cents: number
          category_id: string
          code: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string
          featured: boolean
          id: string
          image_path: string | null
          name: string
          promotion_ends_at: string | null
          promotion_starts_at: string | null
          promotional_price_cents: number | null
          restaurant_id: string
          sort_order: number
          updated_at: string
          updated_by: string | null
          family_id: string | null
          variant_attributes: Json
        }
        Insert: {
          edit_revision?: number
          quantity_threshold_minimum?: number | null
          quantity_threshold_unit_price_cents?: number | null
          active?: boolean
          available?: boolean
          base_price_cents: number
          category_id: string
          code: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string
          featured?: boolean
          id?: string
          image_path?: string | null
          name: string
          promotion_ends_at?: string | null
          promotion_starts_at?: string | null
          promotional_price_cents?: number | null
          restaurant_id: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          family_id?: string | null
          variant_attributes?: Json
        }
        Update: {
          edit_revision?: number
          quantity_threshold_minimum?: number | null
          quantity_threshold_unit_price_cents?: number | null
          active?: boolean
          available?: boolean
          base_price_cents?: number
          category_id?: string
          code?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string
          featured?: boolean
          id?: string
          image_path?: string | null
          name?: string
          promotion_ends_at?: string | null
          promotion_starts_at?: string | null
          promotional_price_cents?: number | null
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          family_id?: string | null
          variant_attributes?: Json
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_restaurant_id_fkey"
            columns: ["category_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "products_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          email: string
          full_name: string
          id: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          email: string
          full_name?: string
          id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      restaurant_members: {
        Row: {
          created_at: string
          id: string
          invited_by: string | null
          restaurant_id: string
          role: Database["public"]["Enums"]["restaurant_role"]
          status: Database["public"]["Enums"]["membership_status"]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          invited_by?: string | null
          restaurant_id: string
          role: Database["public"]["Enums"]["restaurant_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          invited_by?: string | null
          restaurant_id?: string
          role?: Database["public"]["Enums"]["restaurant_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_members_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_order_counters: {
        Row: {
          next_value: number
          restaurant_id: string
          updated_at: string
        }
        Insert: {
          next_value?: number
          restaurant_id: string
          updated_at?: string
        }
        Update: {
          next_value?: number
          restaurant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_order_counters_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: true
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurants: {
        Row: {
          address: string
          city: string
          cover_path: string | null
          created_at: string
          created_by: string | null
          currency_code: string
          default_preparation_minutes: number
          delivery_enabled: boolean
          description: string
          id: string
          inventory_activated_at: string | null
          inventory_business_policy: Json | null
          inventory_cutover_id: string | null
          inventory_mode: string
          inventory_paused_at: string | null
          inventory_version: number
          locale: string
          logo_path: string | null
          minimum_order_cents: number
          name: string
          order_prefix: string
          pickup_enabled: boolean
          primary_color: string
          public_menu_enabled: boolean
          secondary_color: string
          slug: string
          status: Database["public"]["Enums"]["restaurant_status"]
          timezone: string
          trade_name: string
          updated_at: string
          whatsapp_phone_e164: string
          store_enabled: boolean
          store_ordering_policy: string
          store_checkout_whatsapp_enabled: boolean
          store_checkout_online_enabled: boolean
        }
        Insert: {
          address?: string
          city?: string
          cover_path?: string | null
          created_at?: string
          created_by?: string | null
          currency_code?: string
          default_preparation_minutes?: number
          delivery_enabled?: boolean
          description?: string
          id?: string
          inventory_activated_at?: string | null
          inventory_business_policy?: Json | null
          inventory_cutover_id?: string | null
          inventory_mode?: string
          inventory_paused_at?: string | null
          inventory_version?: number
          locale?: string
          logo_path?: string | null
          minimum_order_cents?: number
          name: string
          order_prefix: string
          pickup_enabled?: boolean
          primary_color?: string
          public_menu_enabled?: boolean
          secondary_color?: string
          slug: string
          status?: Database["public"]["Enums"]["restaurant_status"]
          timezone?: string
          trade_name: string
          updated_at?: string
          whatsapp_phone_e164: string
          store_enabled?: boolean
          store_ordering_policy?: string
          store_checkout_whatsapp_enabled?: boolean
          store_checkout_online_enabled?: boolean
        }
        Update: {
          address?: string
          city?: string
          cover_path?: string | null
          created_at?: string
          created_by?: string | null
          currency_code?: string
          default_preparation_minutes?: number
          delivery_enabled?: boolean
          description?: string
          id?: string
          inventory_activated_at?: string | null
          inventory_business_policy?: Json | null
          inventory_cutover_id?: string | null
          inventory_mode?: string
          inventory_paused_at?: string | null
          inventory_version?: number
          locale?: string
          logo_path?: string | null
          minimum_order_cents?: number
          name?: string
          order_prefix?: string
          pickup_enabled?: boolean
          primary_color?: string
          public_menu_enabled?: boolean
          secondary_color?: string
          slug?: string
          status?: Database["public"]["Enums"]["restaurant_status"]
          timezone?: string
          trade_name?: string
          updated_at?: string
          whatsapp_phone_e164?: string
          store_enabled?: boolean
          store_ordering_policy?: string
          store_checkout_whatsapp_enabled?: boolean
          store_checkout_online_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "restaurants_inventory_cutover_id_id_fkey"
            columns: ["inventory_cutover_id", "id"]
            isOneToOne: false
            referencedRelation: "inventory_counts"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      special_hours: {
        Row: {
          closes_at: string | null
          created_at: string
          date: string
          id: string
          is_closed: boolean
          opens_at: string | null
          reason: string | null
          restaurant_id: string
          slot_index: number
          spans_next_day: boolean
          updated_at: string
        }
        Insert: {
          closes_at?: string | null
          created_at?: string
          date: string
          id?: string
          is_closed?: boolean
          opens_at?: string | null
          reason?: string | null
          restaurant_id: string
          slot_index?: number
          spans_next_day?: boolean
          updated_at?: string
        }
        Update: {
          closes_at?: string | null
          created_at?: string
          date?: string
          id?: string
          is_closed?: boolean
          opens_at?: string | null
          reason?: string | null
          restaurant_id?: string
          slot_index?: number
          spans_next_day?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "special_hours_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      get_admin_campaigns: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      save_campaign: {
        Args: { p_restaurant_id: string; p_id: string; p_request_id: string; p_expected_version: number | null; p_document: Json }
        Returns: Json
      }
      get_public_campaigns: {
        Args: { p_restaurant_slug: string; p_channel?: string }
        Returns: Json
      }
      get_public_campaign: {
        Args: { p_restaurant_slug: string; p_campaign_slug: string; p_channel?: string }
        Returns: Json
      }
      get_delivery_schedule_policies: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      get_delivery_estimate: {
        Args: { p_restaurant_slug: string; p_delivery_zone_id: string; p_channel?: string }
        Returns: Json
      }
      save_delivery_schedule_policy: {
        Args: { p_restaurant_id: string; p_zone_id: string; p_policy: Json; p_copy_zone_ids?: string[]; p_expected_revision?: number | null }
        Returns: Json
      }
      save_delivery_zone_settings: {
        Args: { p_restaurant_id: string; p_zone_id: string; p_zone: Json; p_policy: Json; p_copy_zone_ids?: string[]; p_expected_revision?: number | null }
        Returns: Json
      }
      get_public_seller: {
        Args: { p_restaurant_slug: string; p_channel: string; p_seller_id: string }
        Returns: Json
      }
      save_seller: {
        Args: {
          p_restaurant_id: string
          p_id: string
          p_name: string
          p_whatsapp_phone: string
          p_image_path: string | null
          p_active: boolean
          p_menu_enabled: boolean
          p_store_enabled: boolean
        }
        Returns: string
      }
      find_auth_user_by_email: {
        Args: { p_email: string }
        Returns: string | null
      }
      claim_restaurant_invitation: {
        Args: { p_restaurant_id: string; p_user_id: string; p_resend?: boolean; p_expected_role?: Database['public']['Enums']['restaurant_role'] }
        Returns: Json
      }
      finish_restaurant_invitation: {
        Args: { p_lease_id: string; p_success: boolean }
        Returns: boolean
      }
      prepare_image_asset_cleanup: {
        Args: { p_restaurant_id: string; p_path: string }
        Returns: Json
      }
      get_public_catalog_preview: {
        Args: { p_restaurant_slug: string; p_channel?: string; p_product_id?: string | null }
        Returns: Json
      }
      expire_online_reservations_report: {
        Args: { p_before?: string; p_limit?: number }
        Returns: Json
      }
      finish_online_reconciliation: {
        Args: { p_attempt_id: string; p_succeeded: boolean }
        Returns: undefined
      }
      activate_inventory_from_product_stock: {
        Args: { p_restaurant_id: string; p_operation_id: string; p_expected_policy_version: number; p_other_channels?: string }
        Returns: Json
      }
      get_catalog_stock: {
        Args: { p_restaurant_id: string; p_product_ids: string[] }
        Returns: Json
      }
      get_store_offer_order: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      save_store_offer_order: {
        Args: { p_restaurant_id: string; p_expected_revision: string; p_group_ids: string[] }
        Returns: undefined
      }
      submit_catalog_import: {
        Args: { p_restaurant_id: string; p_rows: Json; p_mode: string }
        Returns: Json
      }
      get_product_save_result: {
        Args: { p_restaurant_id: string; p_operation_id: string }
        Returns: Json
      }
      preview_catalog_price_change: {
        Args: { p_restaurant_id: string; p_product_ids: string[]; p_action: Json }
        Returns: Json
      }
      apply_catalog_price_change: {
        Args: { p_restaurant_id: string; p_operation_id: string; p_product_ids: string[]; p_action: Json; p_token: string }
        Returns: Json
      }
      get_catalog_price_change_result: {
        Args: { p_restaurant_id: string; p_operation_id: string }
        Returns: Json
      }
      save_product_catalog_with_stock: {
        Args: { p_restaurant_id: string; p_product: Json; p_groups: Json; p_removed_group_ids: string[]; p_removed_option_ids: string[]; p_operation_id: string; p_stock?: Json }
        Returns: Json
      }
      save_product_family_with_stock: {
        Args: { p_restaurant_id: string; p_family: Json; p_variants: Json; p_operation_id: string; p_stock_rows?: Json }
        Returns: Json
      }
      set_online_checkout_preference: {
        Args: {
          p_attempt_id: string
          p_preference_id: string
          p_checkout_url: string
          p_lease_id: string
        }
        Returns: Json
      }
      save_product_family: {
        Args: {
          p_restaurant_id: string
          p_family: Json
          p_variants: Json
        }
        Returns: Json
      }
      save_payment_oauth_state: {
        Args: {
          p_state_hash: string
          p_encrypted_payload: string
        }
        Returns: undefined
      }
      save_payment_account: {
        Args: {
          p_restaurant_id: string
          p_provider_user_id: string
          p_encrypted_credentials: string
          p_expires_at: string
          p_live_mode: boolean
        }
        Returns: Json
      }
      refresh_payment_account: {
        Args: {
          p_account_id: string
          p_provider_user_id: string
          p_encrypted_credentials: string
          p_expires_at: string
          p_live_mode: boolean
          p_expected_expires_at: string
        }
        Returns: Json
      }
      backfill_payment_account_environment: {
        Args: { p_account_id: string; p_live_mode: boolean }
        Returns: Json
      }
      reconcile_online_payment: {
        Args: {
          p_attempt_id: string
          p_payment_id: string
          p_status: string
          p_amount_cents: number
          p_currency: string
          p_provider_updated_at: string
          p_provider_data?: Json
        }
        Returns: Json
      }
      mark_online_reconciled: {
        Args: {
          p_attempt_id: string
        }
        Returns: undefined
      }
      list_online_reconciliation: {
        Args: {
          p_limit?: number
        }
        Returns: Json
      }
      get_public_catalog: {
        Args: {
          p_restaurant_slug: string
          p_channel?: string
        }
        Returns: Json
      }
      get_public_catalog_revision: {
        Args: { p_restaurant_slug: string; p_channel?: string }
        Returns: Json
      }
      get_public_catalog_meta: {
        Args: { p_restaurant_slug: string; p_channel?: string }
        Returns: Json
      }
      get_public_catalog_page: {
        Args: {
          p_restaurant_slug: string
          p_channel?: string
          p_category_id?: string
          p_search?: string
          p_after_group_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      get_public_catalog_group: {
        Args: {
          p_restaurant_slug: string
          p_channel?: string
          p_group_id?: string
        }
        Returns: Json
      }
      get_public_products_by_ids: {
        Args: {
          p_restaurant_slug: string
          p_channel?: string
          p_product_ids?: string[]
        }
        Returns: Json
      }
      get_payment_connection: {
        Args: {
          p_restaurant_id: string
        }
        Returns: Json
      }
      get_payment_account: {
        Args: {
          p_restaurant_id?: string
          p_provider_user_id?: string
          p_account_id?: string
          p_live_mode?: boolean
        }
        Returns: Json
      }
      get_online_payment_attempt: {
        Args: {
          p_attempt_id: string
        }
        Returns: Json
      }
      get_online_checkout_status: {
        Args: {
          p_action_id: string
          p_token_hash: string
          p_live_mode: boolean
        }
        Returns: Json
      }
      expire_online_reservations: {
        Args: {
          p_before?: string
          p_limit?: number
        }
        Returns: number
      }
      disconnect_payment_account: {
        Args: {
          p_restaurant_id: string
        }
        Returns: Json
      }
      consume_payment_oauth_state: {
        Args: {
          p_state_hash: string
        }
        Returns: Json
      }
      begin_online_checkout: {
        Args: {
          p_request: Json
          p_ip_hash: string
          p_phone_hash: string
          p_client_event_token_hash: string
          p_status_token_hash: string
          p_live_mode: boolean
          p_expected_account_id: string
        }
        Returns: Json
      }
      acquire_payment_account_refresh: {
        Args: {
          p_account_id: string
          p_expected_expires_at: string
        }
        Returns: boolean
      }
      begin_inventory_count: {
        Args: {
          p_operation_id: string
          p_reason: string
          p_restaurant_id: string
        }
        Returns: Json
      }
      cancel_order: {
        Args: { p_order_id: string; p_reason: string }
        Returns: Json
      }
      change_inventory_policy: {
        Args: {
          p_expected_policy_version: number
          p_mode: string
          p_reason: string
          p_restaurant_id: string
        }
        Returns: Json
      }
      check_order_rate_limits: {
        Args: {
          p_ip_hash: string
          p_phone_hash: string
          p_restaurant_slug: string
        }
        Returns: Json
      }
      check_order_recovery_rate_limit: {
        Args: { p_ip_hash: string }
        Returns: Json
      }
      check_rate_limit: {
        Args: {
          p_key_hash: string
          p_limit: number
          p_restaurant_id: string
          p_window_seconds: number
        }
        Returns: boolean
      }
      claim_order: { Args: { p_action_id: string }; Returns: Json }
      cleanup_rate_limits: { Args: { p_before?: string }; Returns: number }
      complete_order: { Args: { p_order_id: string }; Returns: Json }
      confirm_inventory_business_policy: {
        Args: { p_policy: Json; p_restaurant_id: string }
        Returns: Json
      }
      create_order_transaction: {
        Args: {
          p_client_event_token_hash: string
          p_ip_hash: string
          p_phone_hash: string
          p_request: Json
        }
        Returns: Json
      }
      create_restaurant_transaction: {
        Args: {
          p_actor_id: string
          p_admin_email: string
          p_admin_user_id: string
          p_idempotency_key: string
          p_payload: Json
        }
        Returns: Json
      }
      expire_orders: {
        Args: { p_before?: string; p_limit?: number }
        Returns: number
      }
      finish_inventory_count: {
        Args: {
          p_activate?: boolean
          p_count_id: string
          p_no_movements_confirmed: boolean
          p_note: string
          p_pending_order_ids: string[]
          p_rows: Json
        }
        Returns: Json
      }
      get_actor_authorization: { Args: never; Returns: Json }
      get_catalog_import_result: {
        Args: { p_batch_id: string; p_restaurant_id: string }
        Returns: Json
      }
      get_inventory: {
        Args: { p_after?: string; p_limit?: number; p_restaurant_id: string }
        Returns: Json
      }
      get_inventory_overview: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      get_inventory_items: {
        Args: {
          p_restaurant_id: string
          p_after?: string
          p_limit?: number
          p_search?: string
        }
        Returns: Json
      }
      get_order_by_action: { Args: { p_action_id: string }; Returns: Json }
      get_delivery_report: {
        Args: { p_from: string; p_restaurant_id: string; p_to: string }
        Returns: Json
      }
      get_delivery_attention: {
        Args: { p_group: string; p_offset: number; p_restaurant_id: string }
        Returns: Json
      }
      get_shared_order_preparation: {
        Args: { p_order_id: string; p_restaurant_id: string }
        Returns: Json
      }
      get_shared_order_preparation_queue: {
        Args: { p_order_ids: string[]; p_restaurant_id: string }
        Returns: Json
      }
      get_store_operations_report: {
        Args: { p_from: string; p_restaurant_id: string; p_to: string }
        Returns: Json
      }
      get_store_operations_attention: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      get_stage_one_features: { Args: { p_restaurant_id: string }; Returns: Json }
      get_store_account_enabled: { Args: { p_restaurant_slug: string }; Returns: boolean }
      set_store_account_enabled: { Args: { p_restaurant_slug: string; p_enabled: boolean }; Returns: boolean }
      store_account: { Args: { p_action: string; p_restaurant_slug: string; p_input: Json }; Returns: Json }
      get_store_cart_limit: { Args: { p_restaurant_slug: string }; Returns: number | null }
      set_store_cart_limit: { Args: { p_restaurant_slug: string; p_max_units: number | null }; Returns: number | null }
      get_store_replenishment_enabled: { Args: { p_restaurant_slug: string }; Returns: boolean }
      set_store_replenishment_enabled: { Args: { p_restaurant_slug: string; p_enabled: boolean }; Returns: boolean }
      store_replenishment: { Args: { p_action: string; p_restaurant_slug: string; p_input: Json }; Returns: Json }
      get_store_repeat_enabled: { Args: { p_restaurant_slug: string }; Returns: boolean }
      get_store_repeat_order: {
        Args: { p_action_id: string; p_recovery_token_hash: string; p_restaurant_slug: string }
        Returns: Json
      }
      get_order_metrics: {
        Args: { p_from: string; p_restaurant_id: string; p_to: string }
        Returns: Json
      }
      get_public_menu: { Args: { p_restaurant_slug: string }; Returns: Json }
      import_products_batch: {
        Args: { p_mode?: string; p_restaurant_id: string; p_rows: Json }
        Returns: Json
      }
      inventory_adjust: {
        Args: {
          p_external_reference?: string
          p_kind: string
          p_operation_id: string
          p_reason: string
          p_restaurant_id: string
          p_rows: Json
        }
        Returns: Json
      }
      link_order_replacement: {
        Args: {
          p_original_order_id: string
          p_reason: string
          p_replacement_order_id: string
        }
        Returns: Json
      }
      search_admin_products: {
        Args: { p_restaurant_id: string; p_search: string }
        Returns: Database["public"]["Tables"]["products"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_catalog_products: {
        Args: {
          p_restaurant_id: string
          p_search?: string
          p_family_id?: string
          p_unassigned_only?: boolean
          p_after_sort_order?: number
          p_after_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      list_orphan_image_assets: {
        Args: { p_restaurant_id: string }
        Returns: {
          asset_id: string
          issue: string
          path: string
          restaurant_id: string
        }[]
      }
      recover_order_confirmation: {
        Args: { p_action_id: string; p_recovery_token_hash: string }
        Returns: Json
      }
      register_whatsapp_opened: {
        Args: { p_action_id: string; p_token_hash: string }
        Returns: Json
      }
      reverse_order_inventory: {
        Args: {
          p_kind: string
          p_operation_id: string
          p_order_id: string
          p_reason: string
          p_restock: boolean
          p_restock_quantities?: Json
        }
        Returns: Json
      }
      save_product_catalog: {
        Args: {
          p_groups: Json
          p_product: Json
          p_removed_group_ids?: string[]
          p_removed_option_ids?: string[]
          p_restaurant_id: string
        }
        Returns: Json
      }
      save_restaurant_hours: {
        Args: {
          p_delete_regular_ids?: string[]
          p_delete_special_ids?: string[]
          p_regular: Json
          p_restaurant_id: string
          p_special: Json
        }
        Returns: Json
      }
      set_shared_order_preparation_item: {
        Args: {
          p_expected_revision: number
          p_order_id: string
          p_order_item_id: string
          p_restaurant_id: string
          p_state: string
        }
        Returns: Json
      }
      set_restaurant_member_status: {
        Args: {
          p_membership_id: string
          p_status: Database["public"]["Enums"]["membership_status"]
        }
        Returns: Json
      }
      upsert_restaurant_membership: {
        Args: {
          p_actor_id: string
          p_restaurant_id: string
          p_role: Database["public"]["Enums"]["restaurant_role"]
          p_status: Database["public"]["Enums"]["membership_status"]
          p_user_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      audit_action:
        | "create"
        | "update"
        | "delete"
        | "invite"
        | "activate"
        | "suspend"
        | "claim_order"
        | "complete_order"
        | "cancel_order"
        | "import"
      fulfillment_type: "delivery" | "pickup"
      membership_status: "invited" | "active" | "suspended"
      order_actor_type: "customer" | "authenticated_user" | "system"
      order_status:
        | "generated"
        | "whatsapp_opened"
        | "accepted"
        | "completed"
        | "cancelled"
        | "expired"
      payment_adjustment_scope: "subtotal" | "shipping" | "total"
      payment_adjustment_type: "none" | "discount" | "surcharge"
      platform_role: "super_admin"
      restaurant_role: "restaurant_admin" | "order_manager"
      restaurant_status: "draft" | "active" | "suspended"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      audit_action: [
        "create",
        "update",
        "delete",
        "invite",
        "activate",
        "suspend",
        "claim_order",
        "complete_order",
        "cancel_order",
        "import",
      ],
      fulfillment_type: ["delivery", "pickup"],
      membership_status: ["invited", "active", "suspended"],
      order_actor_type: ["customer", "authenticated_user", "system"],
      order_status: [
        "generated",
        "whatsapp_opened",
        "accepted",
        "completed",
        "cancelled",
        "expired",
      ],
      payment_adjustment_scope: ["subtotal", "shipping", "total"],
      payment_adjustment_type: ["none", "discount", "surcharge"],
      platform_role: ["super_admin"],
      restaurant_role: ["restaurant_admin", "order_manager"],
      restaurant_status: ["draft", "active", "suspended"],
    },
  },
} as const
