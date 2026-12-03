package com.hardus.photomark

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.os.Environment
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import java.io.File

/**
 * Called from the page as window.PhotoMarkAndroid. The bytes are written to the app cache by Rust
 * (write_cache_file) first, so only a file path crosses this bridge.
 */
class PhotoMarkBridge(private val activity: Activity) {
  private fun cacheFile(path: String): File {
    val f = File(path).canonicalFile
    require(f.path.startsWith(activity.cacheDir.canonicalPath)) { "Not an app cache file" }
    return f
  }

  /** Copies a cached image into Pictures/PhotoMark. Returns "" on success, else the error message. */
  @JavascriptInterface
  fun saveToGallery(path: String, mime: String, name: String): String = try {
    val src = cacheFile(path)
    val values = ContentValues().apply {
      put(MediaStore.Images.Media.DISPLAY_NAME, name)
      put(MediaStore.Images.Media.MIME_TYPE, mime)
      put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/PhotoMark")
      put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val resolver = activity.contentResolver
    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
      ?: throw IllegalStateException("Could not create the gallery entry")
    resolver.openOutputStream(uri).use { out ->
      requireNotNull(out) { "Could not open the gallery entry" }
      src.inputStream().use { it.copyTo(out) }
    }
    values.clear()
    values.put(MediaStore.Images.Media.IS_PENDING, 0)
    resolver.update(uri, values, null, null)
    src.delete()
    ""
  } catch (e: Exception) {
    e.message ?: e.toString()
  }

  /** Opens the Android share sheet for a cached image. Returns "" on success, else the error message. */
  @JavascriptInterface
  fun share(path: String, mime: String): String = try {
    val f = cacheFile(path)
    val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", f)
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    activity.runOnUiThread { activity.startActivity(Intent.createChooser(send, null)) }
    ""
  } catch (e: Exception) {
    e.message ?: e.toString()
  }
}
