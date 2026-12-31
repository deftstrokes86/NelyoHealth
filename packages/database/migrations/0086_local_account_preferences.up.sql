-- Local fictional account presentation only; never changes the legal identity or contact methods.
CREATE TABLE nelyo_identity.local_account_preferences (
  account_id UUID PRIMARY KEY REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '' CHECK(char_length(display_name)<=80),
  language TEXT NOT NULL DEFAULT 'English' CHECK(language IN ('English','Yoruba','Igbo','Hausa','Other')),
  large_text BOOLEAN NOT NULL DEFAULT FALSE,
  reduced_motion BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL CHECK(version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
