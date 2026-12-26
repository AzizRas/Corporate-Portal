CREATE TABLE public.audit (
    id integer NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_login text NOT NULL,
    action text NOT NULL,
    details text NOT NULL
);
CREATE SEQUENCE public.audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.audit_id_seq OWNED BY public.audit.id;
CREATE TABLE public.brands (
    id integer NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    logo bytea,
    logo_at timestamp with time zone
);
CREATE SEQUENCE public.brands_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.brands_id_seq OWNED BY public.brands.id;
CREATE TABLE public.calls (
    brand text NOT NULL,
    uuid text NOT NULL,
    ext text NOT NULL,
    started timestamp with time zone NOT NULL,
    talk integer NOT NULL,
    outbound boolean NOT NULL
);
CREATE TABLE public.drafts (
    id bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    client_type text DEFAULT ''::text NOT NULL,
    brand text DEFAULT ''::text NOT NULL,
    product text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    kind text DEFAULT ''::text NOT NULL,
    status text DEFAULT ''::text NOT NULL,
    amo_profile text DEFAULT ''::text NOT NULL,
    amo_lead text DEFAULT ''::text NOT NULL,
    registered date,
    sold date,
    description text DEFAULT ''::text NOT NULL,
    converted boolean NOT NULL,
    request_id bigint,
    closed_at timestamp with time zone,
    cancelled boolean NOT NULL,
    cancel_reason text DEFAULT ''::text NOT NULL,
    comments jsonb DEFAULT '[]'::jsonb NOT NULL
);
CREATE TABLE public.eta_comments (
    id integer NOT NULL,
    eta_id integer NOT NULL,
    login text NOT NULL,
    author text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE SEQUENCE public.eta_comments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.eta_comments_id_seq OWNED BY public.eta_comments.id;
CREATE TABLE public.eta_requests (
    id integer NOT NULL,
    request_id bigint NOT NULL,
    requested_by text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    answered_by text,
    manager_id integer,
    answered_at timestamp with time zone,
    promised_date date,
    reply_note text DEFAULT ''::text NOT NULL,
    category text DEFAULT 'other'::text NOT NULL,
    reminded_at timestamp with time zone,
    auto_reminded_at timestamp with time zone,
    due_notified_at timestamp with time zone,
    office_skip_at timestamp with time zone,
    manager_skip_at timestamp with time zone,
    CONSTRAINT eta_requests_category_check CHECK ((category = ANY (ARRAY['urgent'::text, 'repeat'::text, 'overdue'::text, 'info'::text, 'other'::text]))),
    CONSTRAINT eta_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'answered'::text])))
);
CREATE SEQUENCE public.eta_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.eta_requests_id_seq OWNED BY public.eta_requests.id;
CREATE TABLE public.eta_seen (
    eta_id integer NOT NULL,
    login text NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.feedback (
    id integer NOT NULL,
    brand text NOT NULL,
    chat_id bigint,
    msg_id bigint,
    author bytea,
    points smallint NOT NULL,
    link text,
    body text NOT NULL,
    at timestamp with time zone NOT NULL,
    removed boolean DEFAULT false NOT NULL,
    approved boolean DEFAULT true NOT NULL
);
CREATE SEQUENCE public.feedback_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.feedback_id_seq OWNED BY public.feedback.id;
CREATE TABLE public.filials (
    name text NOT NULL,
    region_id integer
);
CREATE SEQUENCE public.games_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
CREATE TABLE public.history (
    request_id bigint NOT NULL,
    day date NOT NULL,
    received date NOT NULL,
    deadline date NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    filial text NOT NULL,
    brand_id integer NOT NULL,
    creator text DEFAULT ''::text NOT NULL,
    closed date,
    delivery boolean,
    product text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL
);
CREATE TABLE public.imports (
    day date NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_login text NOT NULL,
    total integer NOT NULL,
    incoming integer NOT NULL,
    closed integer NOT NULL,
    open integer NOT NULL,
    id integer NOT NULL,
    written integer DEFAULT 0 NOT NULL
);
CREATE SEQUENCE public.imports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.imports_id_seq OWNED BY public.imports.id;
CREATE TABLE public.leader (
    one boolean DEFAULT true NOT NULL,
    token text,
    uploaded_at timestamp with time zone,
    CONSTRAINT leader_one_check CHECK (one)
);
CREATE TABLE public.leader_incoming (
    brand text NOT NULL,
    region text NOT NULL,
    day date NOT NULL,
    n integer NOT NULL,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT leader_incoming_n_check CHECK ((n >= 0))
);
CREATE TABLE public.leader_requests (
    id bigint NOT NULL,
    received date NOT NULL,
    brand text NOT NULL,
    filial text,
    region text,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.managers (
    id integer NOT NULL,
    name text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    file_name text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    photo bytea,
    photo_at timestamp with time zone
);
CREATE SEQUENCE public.managers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.managers_id_seq OWNED BY public.managers.id;
CREATE TABLE public.operators (
    id integer NOT NULL,
    brand text NOT NULL,
    ext text NOT NULL,
    name text NOT NULL,
    user_id integer,
    since date DEFAULT '2000-01-01'::date NOT NULL,
    till date,
    CONSTRAINT operators_check CHECK (((till IS NULL) OR (till >= since)))
);
CREATE SEQUENCE public.operators_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.operators_id_seq OWNED BY public.operators.id;
CREATE TABLE public.part_photos (
    id integer NOT NULL,
    part_id integer NOT NULL,
    file text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE SEQUENCE public.part_photos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.part_photos_id_seq OWNED BY public.part_photos.id;
CREATE TABLE public.pbx_sync (
    brand text NOT NULL,
    synced_to timestamp with time zone NOT NULL
);
CREATE TABLE public.regions (
    id integer NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    manager_id integer
);
CREATE SEQUENCE public.regions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.regions_id_seq OWNED BY public.regions.id;
CREATE TABLE public.request_parts (
    id integer NOT NULL,
    request_id bigint NOT NULL,
    name text NOT NULL,
    qty integer NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'asked'::text NOT NULL,
    manager_id integer,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'part'::text NOT NULL,
    url text DEFAULT ''::text NOT NULL,
    status_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    akt_status text DEFAULT ''::text NOT NULL,
    akt_reason text DEFAULT ''::text NOT NULL,
    akt_by text,
    akt_at timestamp with time zone,
    akt_new boolean DEFAULT false NOT NULL,
    CONSTRAINT request_parts_akt_status_check CHECK ((akt_status = ANY (ARRAY[''::text, 'accepted'::text, 'ready'::text, 'cancelled'::text]))),
    CONSTRAINT request_parts_kind_check CHECK ((kind = ANY (ARRAY['part'::text, 'firmware'::text]))),
    CONSTRAINT request_parts_qty_check CHECK (((qty >= 1) AND (qty <= 999))),
    CONSTRAINT request_parts_status_check CHECK ((status = ANY (ARRAY['asked'::text, 'notfound'::text, 'ordered'::text, 'arrived'::text, 'given'::text, 'cancelled'::text])))
);
CREATE SEQUENCE public.request_parts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.request_parts_id_seq OWNED BY public.request_parts.id;
CREATE TABLE public.request_phones (
    request_id bigint NOT NULL,
    hash bytea NOT NULL
);
CREATE TABLE public.schema_migrations (
    name text NOT NULL
);
CREATE TABLE public.user_brands (
    user_id integer NOT NULL,
    brand_id integer NOT NULL
);
CREATE TABLE public.users (
    id integer NOT NULL,
    login text NOT NULL,
    pass_hash text NOT NULL,
    role text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    manager_id integer,
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'supervisor'::text, 'senior'::text, 'operator'::text, 'manager'::text, 'brand'::text])))
);
CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;
CREATE TABLE public.yearly (
    id bigint NOT NULL,
    received date NOT NULL,
    closed date,
    kind text NOT NULL,
    product text NOT NULL,
    brand text NOT NULL,
    model text NOT NULL,
    filial text NOT NULL,
    broken text NOT NULL
);
ALTER TABLE ONLY public.audit ALTER COLUMN id SET DEFAULT nextval('public.audit_id_seq'::regclass);
ALTER TABLE ONLY public.brands ALTER COLUMN id SET DEFAULT nextval('public.brands_id_seq'::regclass);
ALTER TABLE ONLY public.eta_comments ALTER COLUMN id SET DEFAULT nextval('public.eta_comments_id_seq'::regclass);
ALTER TABLE ONLY public.eta_requests ALTER COLUMN id SET DEFAULT nextval('public.eta_requests_id_seq'::regclass);
ALTER TABLE ONLY public.feedback ALTER COLUMN id SET DEFAULT nextval('public.feedback_id_seq'::regclass);
ALTER TABLE ONLY public.imports ALTER COLUMN id SET DEFAULT nextval('public.imports_id_seq'::regclass);
ALTER TABLE ONLY public.managers ALTER COLUMN id SET DEFAULT nextval('public.managers_id_seq'::regclass);
ALTER TABLE ONLY public.operators ALTER COLUMN id SET DEFAULT nextval('public.operators_id_seq'::regclass);
ALTER TABLE ONLY public.part_photos ALTER COLUMN id SET DEFAULT nextval('public.part_photos_id_seq'::regclass);
ALTER TABLE ONLY public.regions ALTER COLUMN id SET DEFAULT nextval('public.regions_id_seq'::regclass);
ALTER TABLE ONLY public.request_parts ALTER COLUMN id SET DEFAULT nextval('public.request_parts_id_seq'::regclass);
ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);
ALTER TABLE ONLY public.audit
    ADD CONSTRAINT audit_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_name_key UNIQUE (name);
ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.calls
    ADD CONSTRAINT calls_pkey PRIMARY KEY (brand, uuid);
ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.eta_comments
    ADD CONSTRAINT eta_comments_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.eta_requests
    ADD CONSTRAINT eta_requests_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.eta_seen
    ADD CONSTRAINT eta_seen_pkey PRIMARY KEY (eta_id, login);
ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_chat_id_msg_id_key UNIQUE (chat_id, msg_id);
ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.filials
    ADD CONSTRAINT filials_pkey PRIMARY KEY (name);
ALTER TABLE ONLY public.history
    ADD CONSTRAINT history_pkey PRIMARY KEY (request_id, day);
ALTER TABLE ONLY public.imports
    ADD CONSTRAINT imports_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.leader_incoming
    ADD CONSTRAINT leader_incoming_pkey PRIMARY KEY (brand, region, day);
ALTER TABLE ONLY public.leader
    ADD CONSTRAINT leader_pkey PRIMARY KEY (one);
ALTER TABLE ONLY public.leader_requests
    ADD CONSTRAINT leader_requests_pkey PRIMARY KEY (brand, id);
ALTER TABLE ONLY public.managers
    ADD CONSTRAINT managers_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.operators
    ADD CONSTRAINT operators_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.part_photos
    ADD CONSTRAINT part_photos_file_key UNIQUE (file);
ALTER TABLE ONLY public.part_photos
    ADD CONSTRAINT part_photos_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.pbx_sync
    ADD CONSTRAINT pbx_sync_pkey PRIMARY KEY (brand);
ALTER TABLE ONLY public.regions
    ADD CONSTRAINT regions_name_key UNIQUE (name);
ALTER TABLE ONLY public.regions
    ADD CONSTRAINT regions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.request_parts
    ADD CONSTRAINT request_parts_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.request_phones
    ADD CONSTRAINT request_phones_pkey PRIMARY KEY (request_id, hash);
ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (name);
ALTER TABLE ONLY public.user_brands
    ADD CONSTRAINT user_brands_pkey PRIMARY KEY (user_id, brand_id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_login_key UNIQUE (login);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.yearly
    ADD CONSTRAINT yearly_pkey PRIMARY KEY (id);
CREATE INDEX calls_ext ON public.calls USING btree (brand, ext, started);
CREATE INDEX calls_started ON public.calls USING btree (started);
CREATE INDEX eta_comments_eta ON public.eta_comments USING btree (eta_id, id);
CREATE UNIQUE INDEX eta_requests_one_pending ON public.eta_requests USING btree (request_id) WHERE (status = 'pending'::text);
CREATE INDEX eta_requests_request ON public.eta_requests USING btree (request_id, id DESC);
CREATE INDEX feedback_at ON public.feedback USING btree (at);
CREATE INDEX feedback_author ON public.feedback USING btree (brand, author, at);
CREATE INDEX history_day ON public.history USING btree (day);
CREATE INDEX imports_day ON public.imports USING btree (day);
CREATE UNIQUE INDEX managers_name ON public.managers USING btree (lower(name));
CREATE INDEX part_photos_part ON public.part_photos USING btree (part_id);
CREATE INDEX request_parts_request ON public.request_parts USING btree (request_id);
CREATE INDEX request_phones_hash ON public.request_phones USING btree (hash);
ALTER TABLE ONLY public.eta_comments
    ADD CONSTRAINT eta_comments_eta_id_fkey FOREIGN KEY (eta_id) REFERENCES public.eta_requests(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.eta_requests
    ADD CONSTRAINT eta_requests_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.managers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.eta_seen
    ADD CONSTRAINT eta_seen_eta_id_fkey FOREIGN KEY (eta_id) REFERENCES public.eta_requests(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.filials
    ADD CONSTRAINT filials_region_id_fkey FOREIGN KEY (region_id) REFERENCES public.regions(id);
ALTER TABLE ONLY public.history
    ADD CONSTRAINT history_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id);
ALTER TABLE ONLY public.history
    ADD CONSTRAINT history_filial_fkey FOREIGN KEY (filial) REFERENCES public.filials(name);
ALTER TABLE ONLY public.operators
    ADD CONSTRAINT operators_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.part_photos
    ADD CONSTRAINT part_photos_part_id_fkey FOREIGN KEY (part_id) REFERENCES public.request_parts(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.regions
    ADD CONSTRAINT regions_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.managers(id);
ALTER TABLE ONLY public.request_parts
    ADD CONSTRAINT request_parts_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.managers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.user_brands
    ADD CONSTRAINT user_brands_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_brands
    ADD CONSTRAINT user_brands_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.managers(id) ON DELETE SET NULL;
-- Qadam portali bilan ikki tomonlama sinxron (o'tish davri). Ma'lumotni portal ko'chiradi, bu yerda faqat ikki narsa kerak.
-- 1) Raqamlar to'qnashmasin: dashboard toq raqam beradi, portal juft. Tartib (kattasi — yangisi) saqlanadi.
DO $$
DECLARE t text; top bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['request_parts','part_photos','eta_requests','eta_comments','audit'] LOOP
    EXECUTE format('LOCK TABLE %I IN SHARE ROW EXCLUSIVE MODE', t);
    EXECUTE format('SELECT greatest(coalesce(max(id), 0), (SELECT last_value FROM %I)) FROM %I', t || '_id_seq', t) INTO top;
    EXECUTE format('ALTER SEQUENCE %I INCREMENT BY 2 RESTART WITH %s', t || '_id_seq', top + 1 + top % 2);
  END LOOP;
END $$;
-- 2) Portalda qilingan ish haqida xabar: ochiq sahifalar yangilanadi, push yuboriladi, rasm diskka yoziladi (src/inbox.js). Ishlangan qator o'chadi.
CREATE TABLE sync_inbox (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  refs int[] NOT NULL DEFAULT '{}', -- so'rov, izoh yoki zapchast raqamlari
  file text,        -- rasm nomi
  body bytea        -- rasmning o'zi
);
