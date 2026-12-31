terraform {
  required_version = ">= 1.10"

  # State lives in its own private, versioned bucket, created by hand
  # outside this configuration.
  backend "s3" {
    bucket       = "lisitsyn-me-terraform-state"
    key          = "terraform.tfstate"
    region       = "us-east-1"
    use_lockfile = true
    encrypt      = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# S3 bucket for website hosting
resource "aws_s3_bucket" "website" {
  bucket = var.bucket_name
}

resource "aws_s3_bucket_website_configuration" "website" {
  bucket = aws_s3_bucket.website.id

  index_document {
    suffix = "index.html"
  }

  error_document {
    key = "error.html"
  }
}

resource "aws_s3_bucket_versioning" "website" {
  bucket = aws_s3_bucket.website.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "website" {
  bucket = aws_s3_bucket.website.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "website" {
  bucket = aws_s3_bucket.website.id

  block_public_acls       = false
  block_public_policy     = false
  ignore_public_acls      = false
  restrict_public_buckets = false
}

resource "aws_s3_bucket_policy" "website" {
  bucket     = aws_s3_bucket.website.id
  depends_on = [aws_s3_bucket_public_access_block.website]

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "PublicReadGetObject"
        Effect    = "Allow"
        Principal = "*"
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.website.arn}/*"
      },
    ]
  })
}

# S3 bucket for CloudFront access logs
resource "aws_s3_bucket" "logs" {
  bucket = "${var.bucket_name}-logs"
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    id     = "delete_old_logs"
    status = "Enabled"

    filter {
      prefix = "cloudfront-logs/"
    }

    expiration {
      days = 90 # Keep logs for 90 days
    }

    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

resource "aws_s3_bucket_acl" "logs" {
  bucket     = aws_s3_bucket.logs.id
  acl        = "private"
  depends_on = [aws_s3_bucket_ownership_controls.logs]
}

resource "aws_s3_bucket_ownership_controls" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

resource "aws_s3_bucket_public_access_block" "logs" {
  bucket = aws_s3_bucket.logs.id

  block_public_acls       = false # CloudFront needs ACL access
  block_public_policy     = true
  ignore_public_acls      = false # CloudFront needs ACL access
  restrict_public_buckets = true
}

# The certificate for the domain and the names that redirect to it. DNS
# is at the registrar, not Route53, so the validation records in the
# certificate_validation_records output are added there by hand;
# aws_acm_certificate_validation waits until ACM sees them.
resource "aws_acm_certificate" "website" {
  domain_name               = var.domain_name
  subject_alternative_names = var.redirect_domain_names
  validation_method         = "DNS"
  tags                      = var.tags

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_acm_certificate_validation" "website" {
  certificate_arn = aws_acm_certificate.website.arn
}

# Answers requests for any other name, such as www, with a permanent
# redirect to the same path and query on the domain.
resource "aws_cloudfront_function" "redirect" {
  name    = "${var.bucket_name}-redirect"
  runtime = "cloudfront-js-2.0"
  comment = "Redirect other names to ${var.domain_name}"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var request = event.request;
      if (request.headers.host.value === "${var.domain_name}") return request;
      var query = Object.keys(request.querystring).map(function (name) {
        var q = request.querystring[name];
        var values = q.multiValue ? q.multiValue : [q];
        return values.map(function (v) { return v.value === "" ? name : name + "=" + v.value; }).join("&");
      }).join("&");
      return {
        statusCode: 301,
        statusDescription: "Moved Permanently",
        headers: { location: { value: "https://${var.domain_name}" + request.uri + (query ? "?" + query : "") } },
      };
    }
  EOT
}

# Answers /identify with where CloudFront places the viewer, from their
# IP address, as JSON: {"city":"London","region":"England","country":"GB"}.
# The news window (assets/js/page/news.js) names the visitor with it.
resource "aws_cloudfront_function" "identify" {
  name    = "${var.bucket_name}-identify"
  runtime = "cloudfront-js-2.0"
  comment = "Answer /identify with the viewer's city, region and country"
  publish = true
  code    = file("${path.module}/identify.js")
}

# Adds CloudFront's viewer location headers to /identify requests, so the
# identify function can read them.
resource "aws_cloudfront_origin_request_policy" "identify" {
  name = "${var.bucket_name}-identify"

  cookies_config {
    cookie_behavior = "none"
  }
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = ["CloudFront-Viewer-City", "CloudFront-Viewer-Country-Region-Name", "CloudFront-Viewer-Country"]
    }
  }
  query_strings_config {
    query_string_behavior = "none"
  }
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# Pages and files are compressed with Brotli for browsers that take it,
# gzip otherwise. TTLs follow each object's Cache-Control (see
# aws_s3_object.website_files) within these bounds.
resource "aws_cloudfront_cache_policy" "website" {
  name        = "${var.bucket_name}-cache"
  min_ttl     = 0
  default_ttl = 3600
  max_ttl     = 86400

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true

    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# Security headers on every response. The pages carry their styles and a
# few scripts inline (tools/build_site.py) and images and fonts as data: URLs;
# the Google tag loads from googletagmanager.com and reports to Google
# Analytics.
resource "aws_cloudfront_response_headers_policy" "website" {
  name = "${var.bucket_name}-security"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      override                   = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    content_security_policy {
      content_security_policy = join("; ", [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://*.googletagmanager.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com",
        "font-src 'self' data:",
        "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ])
      override = true
    }
  }
}

# CloudFront distribution
resource "aws_cloudfront_origin_access_control" "website" {
  name                              = "${var.bucket_name}-oac"
  description                       = "OAC for ${var.bucket_name}"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "website" {
  origin {
    domain_name              = aws_s3_bucket.website.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.website.id
    origin_id                = "S3-${var.bucket_name}"
  }

  enabled             = true
  is_ipv6_enabled     = true
  comment             = "CloudFront distribution for ${var.bucket_name}"
  default_root_object = "index.html"

  aliases = concat([var.domain_name], var.redirect_domain_names)

  # Enable access logging
  logging_config {
    include_cookies = false
    bucket          = aws_s3_bucket.logs.bucket_domain_name
    prefix          = "cloudfront-logs/"
  }

  default_cache_behavior {
    allowed_methods  = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods   = ["GET", "HEAD"]
    target_origin_id = "S3-${var.bucket_name}"

    cache_policy_id            = aws_cloudfront_cache_policy.website.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.website.id
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = true

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.redirect.arn
    }
  }

  ordered_cache_behavior {
    path_pattern     = "/identify"
    allowed_methods  = ["GET", "HEAD"]
    cached_methods   = ["GET", "HEAD"]
    target_origin_id = "S3-${var.bucket_name}"

    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.identify.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.website.id
    viewer_protocol_policy     = "redirect-to-https"

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.identify.arn
    }
  }

  custom_error_response {
    error_code         = 404
    response_code      = 404
    response_page_path = "/error.html"
  }

  # S3 answers 403 for a missing object when the bucket is private to
  # CloudFront, so serve those as 404s with the error page too.
  custom_error_response {
    error_code         = 403
    response_code      = 404
    response_page_path = "/error.html"
  }

  price_class = var.cloudfront_price_class

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.website.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = var.tags
}

# Route53 record (optional, only if domain_name is provided)
resource "aws_route53_record" "website" {
  count   = var.domain_name != "" && var.hosted_zone_id != "" ? 1 : 0
  zone_id = var.hosted_zone_id
  name    = var.domain_name
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.website.domain_name
    zone_id                = aws_cloudfront_distribution.website.hosted_zone_id
    evaluate_target_health = false
  }
}

# Upload website files (html, assets, css and the root files clients ask
# for by name)
locals {
  # The site as `make build` leaves it in build/: the committed files, with
  # the styles and scripts inlined into the pages by tools/build_site.py.
  # Reading build/index.html fails the plan when there is no build, rather
  # than planning to delete the live site.
  site_dir = length(file("${path.module}/../build/index.html")) > 0 ? "${path.module}/../build" : ""

  # Define patterns for files to include
  website_files = setunion(
    fileset(local.site_dir, "*.html"),
    fileset(local.site_dir, "{favicon.ico,apple-touch-icon.png,robots.txt,sitemap.xml}"),
    fileset(local.site_dir, "assets/**"),
    fileset(local.site_dir, "css/**")
  )

  # Filter out any unwanted files that might have been included
  filtered_files = toset([
    for file in local.website_files : file
    if !startswith(file, "terraform/") &&
    !startswith(basename(file), ".") &&
    !startswith(file, ".git/") &&
    !startswith(file, "Makefile") &&
    !endswith(file, ".tf") &&
    !endswith(file, ".tfvars") &&
    !endswith(file, ".tfstate") &&
    !endswith(file, ".md") &&
    !endswith(file, ".br")
  ])

  # The bundles, which tools/build_site.py has compressed (<name>.br beside
  # each) further than CloudFront does: those are uploaded in their place.
  # Every client is sent them compressed, so only what a browser that runs
  # the map asks for is among them, not the pages.
  compressed_files = toset([
    for file in local.filtered_files : file
    if fileexists("${local.site_dir}/${file}.br")
  ])
  sources = {
    for file in local.filtered_files : file => "${local.site_dir}/${file}${contains(local.compressed_files, file) ? ".br" : ""}"
  }
}

resource "aws_s3_object" "website_files" {
  for_each = local.filtered_files

  bucket = aws_s3_bucket.website.id
  key    = each.value
  source = local.sources[each.value]

  content_encoding = contains(local.compressed_files, each.value) ? "br" : null

  # Set content type based on file extension
  content_type = lookup({
    "html"  = "text/html"
    "css"   = "text/css"
    "js"    = "application/javascript"
    "json"  = "application/json"
    "png"   = "image/png"
    "jpg"   = "image/jpeg"
    "jpeg"  = "image/jpeg"
    "gif"   = "image/gif"
    "svg"   = "image/svg+xml"
    "ico"   = "image/x-icon"
    "txt"   = "text/plain"
    "xml"   = "application/xml"
    "webp"  = "image/webp"
    "woff2" = "font/woff2"
  }, split(".", each.value)[length(split(".", each.value)) - 1], "binary/octet-stream")

  # File names carry no version, so browsers check pages, scripts, styles
  # and data on every load (a cheap 304 when unchanged) and never run a
  # mix of old and new scripts. Images and fonts change rarely and keep
  # for a day. CloudFront keeps everything for a day (s-maxage), as
  # tools/deploy.sh clears its cache on every deploy.
  cache_control = contains(["png", "jpg", "jpeg", "gif", "svg", "ico", "webp", "woff2"], lower(split(".", each.value)[length(split(".", each.value)) - 1])) ? "public, max-age=86400" : "public, max-age=0, s-maxage=86400, must-revalidate"

  etag = filemd5(local.sources[each.value])
}
