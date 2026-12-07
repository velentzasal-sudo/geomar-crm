import { createClient } from '@supabase/supabase-js'

export const supabase = createClient(
  'https://jgxtuaqijzrpdeqbbrbr.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpneHR1YXFpanpycGRlcWJicmJyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIwNjAzNzgsImV4cCI6MjEwNzYzNjM3OH0.VuJ-0n0rz_dYyiJ53xYG5_sKTPYyIwJ0yRCkhrVHbOU'
)
