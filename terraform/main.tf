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
  bucket = aws_s3_bucket.website.id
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
      days = 90  # Keep logs for 90 days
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

  block_public_acls       = false  # CloudFront needs ACL access
  block_public_policy     = true
  ignore_public_acls      = false  # CloudFront needs ACL access
  restrict_public_buckets = true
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

  aliases = var.domain_name != "" ? [var.domain_name] : []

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

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }

    viewer_protocol_policy = "redirect-to-https"
    min_ttl                = 0
    default_ttl            = 3600
    max_ttl                = 86400
    compress               = true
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
    cloudfront_default_certificate = var.domain_name == "" ? true : false
    acm_certificate_arn            = var.domain_name != "" ? var.ssl_certificate_arn : null
    ssl_support_method             = var.domain_name != "" ? "sni-only" : null
    minimum_protocol_version       = var.domain_name != "" ? "TLSv1.2_2021" : null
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
    fileset(local.site_dir, "{favicon.ico,apple-touch-icon.png,robots.txt}"),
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
       !endswith(file, ".md")
  ])
}

resource "aws_s3_object" "website_files" {
  for_each = local.filtered_files
  
  bucket = aws_s3_bucket.website.id
  key    = each.value
  source = "${local.site_dir}/${each.value}"
  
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
    "webp"  = "image/webp"
    "woff2" = "font/woff2"
  }, split(".", each.value)[length(split(".", each.value)) - 1], "binary/octet-stream")

  # File names carry no version, so browsers check pages, scripts, styles
  # and data on every load (a cheap 304 when unchanged) and never run a
  # mix of old and new scripts. Images and fonts change rarely and keep
  # for a day. CloudFront keeps everything for a day (s-maxage), as
  # tools/deploy.sh clears its cache on every deploy.
  cache_control = contains(["png", "jpg", "jpeg", "gif", "svg", "ico", "webp", "woff2"], lower(split(".", each.value)[length(split(".", each.value)) - 1])) ? "public, max-age=86400" : "public, max-age=0, s-maxage=86400, must-revalidate"

  etag = filemd5("${local.site_dir}/${each.value}")
}
